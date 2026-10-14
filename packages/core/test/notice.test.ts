import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import {
  addRankHold, addStaff, day, decideLeaveRequest, giveWarning, leaveRange, noticeText, requestLeave, seedRanks, when,
  type Actor, type DiscordGateway, type Notice,
} from "../src/index.js";

const boss: Actor = { id: "boss", source: "DISCORD" };
const DAY = 86_400_000;

/** gateway שתופס את ההודעות כמו שהן (לא כטקסט) */
const gw = () => {
  const dms: Notice[] = [];
  const alerts: Notice[] = [];
  const g: DiscordGateway = {
    syncMember: vi.fn(async () => ({ notes: [] })),
    dm: vi.fn(async (_id: string, n: string | Notice) => { dms.push(n as Notice); return true; }),
    alert: vi.fn(async (n: string | Notice) => { alerts.push(n as Notice); }),
    report: vi.fn(async () => {}),
  };
  return { g, dms, alerts };
};

async function reset() {
  await prisma.auditLog.deleteMany();
  await prisma.notificationLog.deleteMany();
  await prisma.staffMember.deleteMany();
  await prisma.setting.deleteMany();
  await seedRanks();
}
beforeEach(reset);
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("Discord timestamps", () => {
  const d = new Date("2026-10-13T19:42:00Z");
  it("moment: full date + relative, like 'Tuesday, October 13, 2026 10:42 PM (a day ago)'", () => {
    expect(when(d)).toBe("<t:1791920520:F> (<t:1791920520:R>)");
  });
  it("date only", () => expect(day(d)).toBe("<t:1791920520:D>"));
});

describe("noticeText", () => {
  it("flattens title, description and fields", () => {
    expect(noticeText({ tone: "info", title: "כותרת", description: "תיאור", fields: [{ name: "שדה", value: "ערך" }] }))
      .toBe("כותרת\nתיאור\nשדה: ערך");
    expect(noticeText("טקסט רגיל")).toBe("טקסט רגיל");
  });
});

describe("messages are structured, formal and clear", () => {
  it("warning DM: title, type, expiry as a Discord date, reason", async () => {
    const { g, dms } = gw();
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    const expiresAt = new Date(Date.now() + 10 * DAY);
    await giveWarning(boss, { discordId: "u1", reason: "איחור למשמרת", type: "DOUBLE", expiresAt }, g);
    const n = dms[0]!;
    expect(n).toMatchObject({ tone: "warning", title: expect.stringContaining("אזהרה") });
    const field = (name: string) => n.fields!.find((f) => f.name === name)?.value;
    expect(field("סוג")).toBe("כפולה");
    expect(field("סיבה")).toBe("איחור למשמרת");
    expect(field("בתוקף עד")).toBe(when(expiresAt));
  });

  it("threshold alert to management is a danger notice with weight and score", async () => {
    const { g, alerts } = gw();
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    await giveWarning(boss, { discordId: "u1", reason: "x", type: "PRE_REMOVAL" }, g);
    expect(alerts[0]).toMatchObject({ tone: "danger" });
    expect(noticeText(alerts[0]!)).toContain("<@u1>");
    expect(alerts[0]!.fields!.map((f) => f.name)).toEqual(expect.arrayContaining(["משקל אזהרות", "ציון"]));
  });

  it("leave decision DMs: approved = success, denied = danger with the reason", async () => {
    const { g, dms } = gw();
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    const r = leaveRange(new Date(Date.now() + DAY), new Date(Date.now() + 3 * DAY));
    const a = await requestLeave({ id: "u1", source: "DISCORD" }, "u1", r, "מילואים");
    await decideLeaveRequest(boss, a.id, true, undefined, g);
    const approved = dms.find((n) => n.title.includes("אושרה"))!;
    expect(approved.tone).toBe("success");
    expect(approved.fields!.find((f) => f.name === "מתאריך")?.value).toBe(day(r.from));

    const r2 = leaveRange(new Date(Date.now() + 10 * DAY), new Date(Date.now() + 11 * DAY));
    const b = await requestLeave({ id: "u1", source: "DISCORD" }, "u1", r2, "טיול");
    await decideLeaveRequest(boss, b.id, false, "תקופה עמוסה", g);
    const denied = dms.find((n) => n.title.includes("נדחתה"))!;
    expect(denied.tone).toBe("danger");
    expect(denied.fields!.find((f) => f.name === "סיבת הדחייה")?.value).toBe("תקופה עמוסה");
  });

  it("rank hold DM: until when and why", async () => {
    const { g, dms } = gw();
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    await addRankHold(boss, "u1", "חוסר בגרות", null, g);
    expect(dms[0]).toMatchObject({ tone: "warning" });
    expect(dms[0]!.fields).toEqual(expect.arrayContaining([
      { name: "עד", value: "עד להודעה חדשה", inline: true },
      { name: "סיבה", value: "חוסר בגרות" },
    ]));
  });
});
