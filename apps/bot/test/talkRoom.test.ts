import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DiscordAPIError, RESTJSONErrorCodes, type Client } from "discord.js";
import { prisma } from "@ng/db";
import { addStaff, seedRanks } from "@ng/core";
import { sendTalkRoom } from "../src/talkRoom.js";

const A = "100000000000000002";
const ROOM = "800000000000000001";

const apiError = (code: number, status = 404) =>
  new DiscordAPIError({ code, message: "x" }, code, status, "GET", `/channels/${ROOM}`, { body: undefined, files: undefined });
const gw = () => ({ syncMember: vi.fn(), dm: vi.fn(async () => true), alert: vi.fn(async () => {}), report: vi.fn(async () => {}) });
const clientWith = (fetch: () => Promise<unknown>) => ({ channels: { fetch: vi.fn(fetch) } }) as unknown as Client;
const room = (send: (p: unknown) => Promise<unknown>) => ({ isSendable: () => true, send });

async function reset() {
  for (const t of ["pendingAction", "auditLog", "staffTalk", "staffMember"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
}
const talk = (data: Record<string, unknown> = {}) => prisma.staffTalk.create({
  data: { discordId: A, subject: "שיחות אישיות", attendees: ["1"], notes: "ממשיך כרגיל", by: "1", raised: "- איך לך בצוות? טוב", mgmtNotes: "", summary: "ממשיך כרגיל", minChange: "20 טיקטים", ...data },
});

beforeEach(async () => {
  await reset();
  await addStaff({ id: "system", source: "SYSTEM" }, { discordId: A, niceName: "Avi", rankKey: "helper", personalChannelId: ROOM });
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("talk summary to the personal room", () => {
  it("posts what was saved, tags only the staff member", async () => {
    const t = await talk();
    const send = vi.fn(async (_p: unknown) => ({}));
    const g = gw();
    await sendTalkRoom(clientWith(async () => room(send)), g, t.id);
    expect(send).toHaveBeenCalledTimes(1);
    const p = send.mock.calls[0]![0] as { content: string; allowedMentions: { users: string[] } };
    expect(p.content.startsWith(`<@${A}>\n### סיכום שיחה אישית ומשמעת | Avi`)).toBe(true);
    expect(p.content).toContain("- איך לך בצוות? טוב");
    expect(p.content).toContain("**הערות הנהלה:**\nאין");
    expect(p.content).toContain("**עדכון במינימום:**\n20 טיקטים");
    expect(p.allowedMentions).toEqual({ users: [A] });
    expect(g.alert).not.toHaveBeenCalled();
  });

  it("a talk removed from the site is not sent", async () => {
    const t = await talk({ hiddenAt: new Date() });
    const send = vi.fn(async () => ({}));
    await sendTalkRoom(clientWith(async () => room(send)), gw(), t.id);
    expect(send).not.toHaveBeenCalled();
  });

  it("no room, or a deleted room: alert management instead; a Discord outage is retried", async () => {
    const t = await talk();
    const g = gw();
    await sendTalkRoom(clientWith(async () => { throw apiError(RESTJSONErrorCodes.UnknownChannel); }), g, t.id);
    expect(g.alert).toHaveBeenCalledTimes(1);
    await prisma.staffMember.update({ where: { discordId: A }, data: { personalChannelId: null } });
    await sendTalkRoom(clientWith(async () => room(vi.fn())), g, t.id);
    expect(g.alert).toHaveBeenCalledTimes(2);
    await prisma.staffMember.update({ where: { discordId: A }, data: { personalChannelId: ROOM } });
    await expect(sendTalkRoom(clientWith(async () => { throw apiError(0, 503); }), g, t.id)).rejects.toThrow();
  });
});
