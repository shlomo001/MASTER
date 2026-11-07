import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@ng/core";

const { reportError } = vi.hoisted(() => ({ reportError: vi.fn(async () => undefined) }));
vi.mock("../src/errors.js", () => ({ reportError, redactTokens: (s: string) => s, initErrorReporting: () => undefined }));

const { prisma } = await import("@ng/db");
const { addStaff, routeMirror, seedRanks } = await import("@ng/core");
const { handleSitButton, handleSitModal, renderSitWatch, SIT_MODAL } = await import("../src/sitWatch.js");
const { isMainOnly } = await import("../src/guilds.js");

const sys: Actor = { id: "system", source: "SYSTEM" };
const MAIN = "600000000000000000";
const CH = "1528179107760701501";
const U = { admin: "300000000000000001", helper: "300000000000000002", mod: "300000000000000003" };

let sent: { content: string; username?: string; avatarURL?: string; allowedMentions?: unknown }[] = [];
let sendFails = false;
let isPublic = false;
let alive = new Set<string>();
const webhook = {
  token: "t", owner: { id: "bot" },
  send: vi.fn(async (m: (typeof sent)[number]) => { if (sendFails) throw new Error("boom"); sent.push(m); return { id: "990000000000000001" }; }),
};
const channel = {
  id: CH, isTextBased: () => true,
  guild: { id: MAIN, roles: { everyone: { id: MAIN } } },
  permissionsFor: () => ({ has: () => isPublic }),
  fetchWebhooks: async () => ({ find: () => webhook }),
  createWebhook: vi.fn(),
  send: vi.fn(async () => { alive.add("new-panel"); return { id: "new-panel" }; }),
  messages: { fetch: vi.fn(async (id: string) => { if (!alive.has(id)) throw new Error("Unknown Message"); return { id }; }) },
};
const client = {
  user: { id: "bot" },
  channels: { fetch: async () => channel },
  guilds: { fetch: async () => ({ members: { fetch: async () => ({ displayName: "Almog", displayAvatarURL: () => "https://cdn/a.png" }) } }) },
};

const panel = (author = "bot") => ({ id: "old-panel", author: { id: author }, delete: vi.fn(async () => { alive.delete("old-panel"); }) });

function modal(user: string, values: Record<string, string>, message = panel()) {
  return {
    user: { id: user }, client, channelId: CH, message, isFromMessage: () => true,
    fields: { getTextInputValue: (k: string) => values[k] ?? "" },
    deferReply: vi.fn(async () => undefined), editReply: vi.fn(async () => undefined),
  };
}
const replyText = (i: { editReply: { mock: { calls: unknown[][] } } }) =>
  (i.editReply.mock.calls.at(-1)![0] as { embeds: { data: { description?: string } }[] }).embeds[0]!.data.description ?? "";

const good = { helper: U.helper, sits: "12", opinion: "שאל שאלות טובות" };

beforeEach(async () => {
  await prisma.sitWatch.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.staffMember.deleteMany();
  await prisma.mgmtMember.deleteMany();
  await seedRanks();
  await addStaff(sys, { discordId: U.admin, niceName: "A", rankKey: "admin" });
  await addStaff(sys, { discordId: U.helper, niceName: "H", rankKey: "helper" });
  await addStaff(sys, { discordId: U.mod, niceName: "M", rankKey: "moderator" });
  sent = []; sendFails = false; isPublic = false; alive = new Set(["old-panel"]);
  channel.send.mockClear(); reportError.mockClear();
  process.env.DISCORD_GUILD_ID = MAIN;
  delete process.env.DRY_RUN;
  delete process.env.OWNER_IDS;
});
afterAll(async () => {
  await prisma.sitWatch.deleteMany();
  await prisma.staffMember.deleteMany();
  await prisma.$disconnect();
});

describe("the roll call message", () => {
  it("is exactly the management's format", () => {
    expect(renderSitWatch({ takerId: U.admin, helperId: U.helper, sits: 12, opinion: "שאל שאלות טובות" })).toEqual({
      content: [
        `שם הצוות הלוקח: <@${U.admin}>`,
        `שם הצוות הנלקח: <@${U.helper}>`,
        "כמות סיטים: 12",
        "חוות הדעת שלכם על הצוות הנלקח: שאל שאלות טובות",
      ].join("\n"),
      users: [U.admin, U.helper],
    });
  });

  it("is not sent to the second server", () => {
    expect(routeMirror({ action: "sit.add", payload: {} }, {})).toBeNull();
  });

  it("the panel command exists only in the main server", () => {
    expect(isMainOnly("sits", "panel")).toBe(true);
  });
});

describe("the button", () => {
  const button = (user: string) => ({ user: { id: user }, reply: vi.fn(async () => undefined), showModal: vi.fn(async (_modal: unknown) => undefined) });

  it("opens the form for an admin", async () => {
    const i = button(U.admin);
    await handleSitButton(i as never);
    expect(i.showModal).toHaveBeenCalledOnce();
    expect((i.showModal.mock.calls[0]![0] as { data: { custom_id: string } }).data.custom_id).toBe(SIT_MODAL);
    expect(i.reply).not.toHaveBeenCalled();
  });

  it("does not open the form for a helper or a moderator", async () => {
    for (const who of [U.helper, U.mod]) {
      const i = button(who);
      await handleSitButton(i as never);
      expect(i.showModal).not.toHaveBeenCalled();
      expect(i.reply).toHaveBeenCalledOnce();
    }
  });
});

describe("sending the form", () => {
  it("counts the watch and posts it in the admin's name, tagging only the two of them", async () => {
    const i = modal(U.admin, good);
    await handleSitModal(i as never);
    const w = await prisma.sitWatch.findFirst();
    expect(w).toMatchObject({ takerId: U.admin, helperId: U.helper, sits: 12, messageId: "990000000000000001" });
    expect(sent).toEqual([{
      content: renderSitWatch(w!).content,
      username: "Almog", avatarURL: "https://cdn/a.png",
      allowedMentions: { users: [U.admin, U.helper], roles: [] },
    }]);
    expect(replyText(i)).toContain("ההתפקדות נשלחה");
  });

  it("moves the button to the bottom: a new panel is posted and only the bot's old one is deleted", async () => {
    const i = modal(U.admin, good);
    await handleSitModal(i as never);
    expect(channel.send).toHaveBeenCalledOnce();
    expect(i.message.delete).toHaveBeenCalledOnce();

    alive.add("old-panel");
    const other = modal(U.admin, good, panel("someone-else"));
    await handleSitModal(other as never);
    expect(other.message.delete).not.toHaveBeenCalled();
  });

  it("a panel already moved by another roll call is not posted twice", async () => {
    alive.delete("old-panel");
    await handleSitModal(modal(U.admin, good) as never);
    expect(sent).toHaveLength(1);
    expect(channel.send).not.toHaveBeenCalled();
  });

  it("a rejected form saves and sends nothing, and gives back what was typed", async () => {
    const i = modal(U.admin, { ...good, helper: U.mod });
    await handleSitModal(i as never);
    expect(await prisma.sitWatch.count()).toBe(0);
    expect(sent).toEqual([]);
    expect(replyText(i)).toContain("לא הלפר");
    expect(replyText(i)).toContain("שאל שאלות טובות");
  });

  it("sits that are not a number are rejected", async () => {
    await handleSitModal(modal(U.admin, { ...good, sits: "12 סיטים" }) as never);
    expect(await prisma.sitWatch.count()).toBe(0);
  });

  it("a failed post keeps the count and alerts", async () => {
    sendFails = true;
    const i = modal(U.admin, good);
    await handleSitModal(i as never);
    expect(await prisma.sitWatch.count()).toBe(1);
    expect(reportError).toHaveBeenCalledOnce();
    expect(replyText(i)).toContain("נספרה");
  });

  it("never posts to a channel open to everyone", async () => {
    isPublic = true;
    await handleSitModal(modal(U.admin, good) as never);
    expect(sent).toEqual([]);
    expect(reportError).toHaveBeenCalledOnce();
  });
});
