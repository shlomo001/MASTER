import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Guild, GuildMember, TextChannel } from "discord.js";
import { prisma } from "@ng/db";
import { audit } from "@ng/core";
import { welcomeNewRoom, welcomeText } from "../src/welcome.js";

/** הודעת "ברוך הבא לצוות" בחדר אישי חדש, בשם ובתמונה של מי שנתן את הרול. */
const NEW = "100000000000000050";
const BOSS = "100000000000000051";
const ROLE = "900000000000000001";

const hookSend = vi.fn(async (_m: Record<string, unknown>) => {});
const hookDelete = vi.fn(async () => {});
let webhookFails = false;
const channel = {
  createWebhook: vi.fn(async () => {
    if (webhookFails) throw new Error("Missing Permissions");
    return { send: hookSend, delete: hookDelete };
  }),
  send: vi.fn(async (_m: Record<string, unknown>) => {}),
} as unknown as TextChannel & { send: ReturnType<typeof vi.fn> };

/** יומן הביקורת של דיסקורד: מי הוסיף את הרול */
let roleGivenBy: string | null = null;
const guild = {
  client: { user: { id: "BOT" } },
  members: {
    me: { permissions: { has: () => true } },
    fetch: vi.fn(async (id: string) => ({
      id, displayName: id === BOSS ? "• S.HS Ravideos •" : "Someone", displayAvatarURL: () => `https://cdn/${id}.png`, user: { bot: false },
    })),
  },
  fetchAuditLogs: vi.fn(async () => ({
    entries: new Map(roleGivenBy ? [["1", {
      targetId: NEW, executorId: roleGivenBy, createdAt: new Date(),
      changes: [{ key: "$add", new: [{ id: ROLE }] }],
    }]] : []),
  })),
} as unknown as Guild;
const member = { id: NEW } as GuildMember;

async function reset() {
  await prisma.auditLog.deleteMany();
  await prisma.notificationLog.deleteMany();
}
beforeEach(async () => {
  await reset();
  vi.clearAllMocks();
  webhookFails = false;
  roleGivenBy = null;
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("welcome message", () => {
  it("the team's exact wording, tagging the new member", () => {
    expect(welcomeText(NEW)).toBe(
      "# ברוך הבא לצוות השרת\n\n**אם את/ה צריך/צריכה עזרה בכל נושא **\n\n**שאלה בעיה או משהו שלא ברור לך**\n\n **אנחנו פה בשבילך.**\n\n"
      + "**אל תהסס/י לפנות אליי בפרטי.**\n\n**אין שאלה טיפשית  עדיף לשאול ולהבין.**\n\n**זמין לכל דבר שצריך**\n\n\n<@100000000000000050>",
    );
  });

  it("added by command or website: sent once, in the name and photo of who added him", async () => {
    await audit({ id: BOSS, source: "DISCORD" }, "staff.add", NEW);
    await welcomeNewRoom(guild, channel, member, ROLE);
    await welcomeNewRoom(guild, channel, member, ROLE);
    expect(hookSend).toHaveBeenCalledOnce();
    expect(hookSend.mock.calls[0]![0]).toEqual({
      content: welcomeText(NEW), username: "• S.HS Ravideos •", avatarURL: `https://cdn/${BOSS}.png`, allowedMentions: { users: [NEW] },
    });
    expect(hookDelete).toHaveBeenCalledOnce();
    expect(channel.send).not.toHaveBeenCalled();
  });

  it("role given by hand in Discord: the sender comes from Discord's audit log", async () => {
    await audit({ id: "system", source: "DISCORD" }, "staff.add", NEW);
    roleGivenBy = BOSS;
    await welcomeNewRoom(guild, channel, member, ROLE);
    expect(hookSend.mock.calls[0]![0]).toMatchObject({ username: "• S.HS Ravideos •" });
  });

  it("a webhook that could not be deleted is reported (its token must not stay around unnoticed)", async () => {
    await audit({ id: BOSS, source: "DISCORD" }, "staff.add", NEW);
    hookDelete.mockRejectedValueOnce(new Error("Missing Permissions"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await welcomeNewRoom(guild, channel, member, ROLE);
    expect(hookSend).toHaveBeenCalledOnce();
    expect(err.mock.calls.some((c) => String(c[0]).includes("Webhook"))).toBe(true);
    err.mockRestore();
  });

  it("imported by /sync (already staff in the server): no welcome message", async () => {
    await audit({ id: "system", source: "DISCORD" }, "staff.add", NEW, { rank: "helper", via: "import" });
    roleGivenBy = BOSS;
    await welcomeNewRoom(guild, channel, member, ROLE);
    expect(hookSend).not.toHaveBeenCalled();
    expect(channel.send).not.toHaveBeenCalled();
  });

  it("no webhook permission or unknown sender: the bot sends the same wording itself", async () => {
    await audit({ id: BOSS, source: "WEB" }, "staff.add", NEW);
    webhookFails = true;
    await welcomeNewRoom(guild, channel, member, ROLE);
    expect(channel.send).toHaveBeenCalledWith({ content: welcomeText(NEW), allowedMentions: { users: [NEW] } });

    // מי שחוזר לצוות מקבל שוב, והפעם לא ידוע מי צירף
    await audit({ id: "system", source: "DISCORD" }, "staff.add", NEW);
    webhookFails = false;
    await welcomeNewRoom(guild, channel, member, ROLE);
    expect(channel.send).toHaveBeenCalledTimes(2);
    expect(hookSend).not.toHaveBeenCalled();
  });
});
