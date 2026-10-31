import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import { updateSettings, type DiscordGateway } from "@ng/core";
import { sendWeeklyReportIfDue } from "../src/scheduler.js";

/** הדוח השבועי: נשלח בזמן, משלים אחרי נפילה, ופעם אחת בלבד. הזמנים בשעון ישראל (יום א' = 0). */
function gw(): DiscordGateway {
  return { syncMember: vi.fn(async () => ({ notes: [] })), dm: vi.fn(async () => true), alert: vi.fn(async () => {}), report: vi.fn(async () => {}) };
}
// יום ראשון, 8.11.2026 (שעון חורף בישראל: UTC+2)
const at = (date: string, hour: number) => new Date(`${date}T${String(hour - 2).padStart(2, "0")}:10:00Z`);
const SUNDAY = "2026-11-08";
const MONDAY = "2026-11-09";
const TUESDAY = "2026-11-10";

beforeEach(async () => {
  await prisma.notificationLog.deleteMany();
  await prisma.reportArchive.deleteMany();
  await prisma.setting.deleteMany();
  await updateSettings({ weeklyReport: { enabled: true, day: 0, hour: 10 } });
});
afterAll(async () => { await prisma.notificationLog.deleteMany(); await prisma.reportArchive.deleteMany(); await prisma.$disconnect(); });

describe("weekly report schedule", () => {
  it("not before its hour; on time; only once", async () => {
    const g = gw();
    expect(await sendWeeklyReportIfDue(g, at(SUNDAY, 9))).toBe(false);
    expect(await sendWeeklyReportIfDue(g, at(SUNDAY, 10))).toBe(true);
    expect(await sendWeeklyReportIfDue(g, at(SUNDAY, 11))).toBe(false);
    expect(g.report).toHaveBeenCalledTimes(1);
  });

  it("the bot was down at that hour: catches up later that day or the next, once", async () => {
    const g = gw();
    expect(await sendWeeklyReportIfDue(g, at(MONDAY, 8))).toBe(true);
    expect(await sendWeeklyReportIfDue(g, at(MONDAY, 9))).toBe(false);
    expect(g.report).toHaveBeenCalledTimes(1);
  });

  it("too late: waits for next week", async () => {
    const g = gw();
    expect(await sendWeeklyReportIfDue(g, at(TUESDAY, 10))).toBe(false);
    expect(g.report).not.toHaveBeenCalled();
  });

  it("a failed send is tried again the next hour", async () => {
    const g = gw();
    vi.mocked(g.report).mockRejectedValueOnce(new Error("Discord down"));
    await expect(sendWeeklyReportIfDue(g, at(SUNDAY, 10))).rejects.toThrow("Discord down");
    expect(await sendWeeklyReportIfDue(g, at(SUNDAY, 11))).toBe(true);
  });

  it("disabled: never", async () => {
    await updateSettings({ weeklyReport: { enabled: false, day: 0, hour: 10 } });
    expect(await sendWeeklyReportIfDue(gw(), at(SUNDAY, 10))).toBe(false);
  });
});
