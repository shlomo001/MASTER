import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatInputCommandInteraction, Client } from "discord.js";
import { prisma } from "@ng/db";
import { addStaff, seedRanks, updateSettings, type Actor, type DiscordGateway } from "@ng/core";
import { handleCommand } from "../src/commands.js";
import { pollActivitySource } from "../src/activitySource.js";
import { importLeaderboardMessage } from "../src/leaderboard.js";

const MAIN = "600000000000000000";
const SECOND = "500000000000000000";
const THIRD = "400000000000000000";
const MANAGER = "300000000000000000";
const USER = "100000000000000001";
const TARGET = "100000000000000002";
const OTHER = "100000000000000003";
const sys: Actor = { id: "system", source: "SYSTEM" };

const gw = { syncMember: vi.fn(async () => ({ notes: [] })), dm: vi.fn(async () => true), alert: vi.fn(), report: vi.fn() } as unknown as DiscordGateway;

let mainRoles: string[] = [];
const memberOfMain = () => ({ id: USER, roles: { cache: new Map(mainRoles.map((r) => [r, {}])), highest: { id: "x", position: 1 } }, guild: { roles: { cache: new Map() } } });
const mainGuild = { id: MAIN, members: { fetch: vi.fn(async () => memberOfMain()) } };

function cmd(guildId: string, name: string, sub: string | null, opts: Record<string, unknown> = {}) {
  const reply = vi.fn(async () => {}), editReply = vi.fn(async () => {});
  const i = {
    guildId, commandName: name, user: { id: USER },
    // בשרת השני יש לו רול שנקרא כמו רול הניהול. הוא לא אמור להיחשב
    member: { id: USER, roles: { cache: new Map([[MANAGER, {}]]) } },
    client: { guilds: { fetch: async () => mainGuild }, users: { fetch: async (id: string) => ({ id }) } },
    options: {
      getSubcommand: () => sub, data: [],
      getString: (k: string) => (opts[k] as string) ?? null,
      getUser: (k: string) => (opts[k] ? { id: opts[k] } : null),
      getInteger: () => null, getBoolean: () => null, getRole: () => null, getChannel: () => null,
    },
    reply, editReply, deferReply: vi.fn(async () => {}), followUp: vi.fn(),
  } as unknown as ChatInputCommandInteraction;
  return { i, reply, editReply };
}
const text = (m: ReturnType<typeof vi.fn>) => JSON.stringify(m.mock.calls.at(-1)?.[0] ?? null);

async function reset() {
  for (const t of ["auditLog", "notificationLog", "staffTalk", "training", "mgmtMember", "activitySnapshot", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
}

beforeEach(async () => {
  await reset();
  mainRoles = [];
  process.env.DISCORD_GUILD_ID = MAIN;
  process.env.MANAGER_ROLE_ID = MANAGER;
  delete process.env.OWNER_IDS;
  await updateSettings({ secondGuild: { guildId: SECOND } });
});
afterAll(async () => { delete process.env.MANAGER_ROLE_ID; await reset(); await prisma.$disconnect(); });

describe("commands in the second server", () => {
  it("a third server is refused", async () => {
    const { i, reply } = cmd(THIRD, "staff", "list");
    await handleCommand(i, gw);
    expect(text(reply)).toContain("לא פועל בשרת");
  });

  it("with no second server configured, its id is refused too", async () => {
    await updateSettings({ secondGuild: { guildId: null } });
    const { i, reply } = cmd(SECOND, "staff", "list");
    await handleCommand(i, gw);
    expect(text(reply)).toContain("לא פועל בשרת");
  });

  it.each([["config", "show"], ["sync", null], ["leave", "panel"]])("%s %s only works in the main server", async (name, sub) => {
    mainRoles = [MANAGER];
    const { i, reply } = cmd(SECOND, name, sub);
    await handleCommand(i, gw);
    expect(text(reply)).toContain("רק בשרת הראשי");
  });

  it("permission comes from the main server, not from the role in the second", async () => {
    const { i, reply } = cmd(SECOND, "staff", "list");
    await handleCommand(i, gw);
    expect(text(reply)).toContain("אין לך הרשאה");
  });

  it("a manager in the main server can run it from the second", async () => {
    mainRoles = [MANAGER];
    const { i, reply, editReply } = cmd(SECOND, "staff", "list");
    await handleCommand(i, gw);
    expect(reply).not.toHaveBeenCalled();
    expect(editReply).toHaveBeenCalled();
    expect(mainGuild.members.fetch).toHaveBeenCalledWith(USER);
  });
});

describe("talks and trainings by command", () => {
  const talk = { user: TARGET, subject: "חוסר פעילות", attendees: `<@${OTHER}>`, notes: "xxx" };

  it("someone outside management is refused, even with the manager role", async () => {
    mainRoles = [MANAGER];
    const { i, editReply } = cmd(MAIN, "talk", "add", talk);
    await handleCommand(i, gw);
    expect(text(editReply)).toContain("רק חבר הנהלה");
    expect(await prisma.staffTalk.count()).toBe(0);
  });

  it("a management member records a talk", async () => {
    await prisma.mgmtMember.create({ data: { discordId: USER, name: "M" } });
    const { i, editReply } = cmd(MAIN, "talk", "add", talk);
    await handleCommand(i, gw);
    expect(text(editReply)).toContain("נרשמה");
    expect(await prisma.staffTalk.findFirst()).toMatchObject({ discordId: TARGET, attendees: [OTHER] });
  });

  it("a talk needs a valid attendee", async () => {
    await prisma.mgmtMember.create({ data: { discordId: USER, name: "M" } });
    const { i, editReply } = cmd(MAIN, "talk", "add", { ...talk, attendees: "מאור" });
    await handleCommand(i, gw);
    expect(text(editReply)).toContain("צריך לתייג");
    expect(await prisma.staffTalk.count()).toBe(0);
  });

  it("training defaults to whoever ran the command as the trainer", async () => {
    await prisma.mgmtMember.create({ data: { discordId: USER, name: "M" } });
    const { i } = cmd(MAIN, "training", "add", { trainees: `<@${TARGET}> ${OTHER}`, subject: "הדרכה לצוות", notes: "XXX" });
    await handleCommand(i, gw);
    expect(await prisma.training.findFirst()).toMatchObject({ trainerId: USER, trainees: [TARGET, OTHER] });
  });
});

describe("the hourly read with a real table", () => {
  const AUTHOR = "700000000000000000";
  const TICKET_AUTHOR = "710000000000000000";
  const reports = (n: number, footer: string) => ({
    id: "r1", author: { id: AUTHOR }, createdAt: new Date("2026-11-02T00:00:00Z"), editedAt: null,
    embeds: [{
      title: "New Gamers | Reports / Questions Leaderboard",
      fields: [{ name: "מקום", value: "1" }, { name: "משתמש", value: `<@${TARGET}>` }, { name: "R - Q", value: `${n} - 0` }],
      footer: { text: footer },
    }],
  });
  const tickets = (n: number, footer: string) => ({
    id: "t1", author: { id: TICKET_AUTHOR }, createdAt: new Date("2026-11-02T00:00:00Z"), editedAt: null,
    embeds: [{ title: "New Gamers | Ticket Leaderboard (1/1)", description: `1. <@${TARGET}> — ${n}`, fields: [], footer: { text: footer } }],
  });
  const client = (r: unknown, t: unknown) => ({
    channels: {
      fetch: async (id: string) => ({ isTextBased: () => true, messages: { fetch: async () => new Map([["0", id === "cr" ? r : t]]) } }),
    },
  }) as unknown as Client;
  const settings = (dryRun: boolean) => updateSettings({
    activitySource: { enabled: true, dryRun, reportsChannelId: "cr", ticketsChannelId: "ct", reportsAuthorId: AUTHOR, ticketsAuthorId: TICKET_AUTHOR },
  });
  const at = new Date("2026-11-03T10:00:00Z");

  beforeEach(() => addStaff(sys, { discordId: TARGET, niceName: "T", rankKey: "helper" }));

  it("dry run reads and writes nothing", async () => {
    await settings(true);
    const r = await pollActivitySource(client(reports(5, "עודכן: 12:00:00, 03.11.2026"), tickets(1, "עודכן לאחרונה: 03.11.2026, 12:00:00")), at);
    expect(r).toEqual({ read: 2, changed: 0 });
    expect(await prisma.activitySnapshot.count()).toBe(0);
  });

  it("updates the percent and keeps the status", async () => {
    await settings(false);
    const before = await prisma.staffMember.findUnique({ where: { discordId: TARGET } });
    const r = await pollActivitySource(client(reports(5, "עודכן: 12:00:00, 03.11.2026"), tickets(1, "עודכן לאחרונה: 03.11.2026, 12:00:00")), at);
    expect(r).toEqual({ read: 2, changed: 2 });
    const after = await prisma.staffMember.findUnique({ where: { discordId: TARGET } });
    expect(after?.activityPct).not.toBeNull();
    expect(after?.activity).toBe(before?.activity);
  });

  it("each table is read only from its own bot", async () => {
    await settings(false);
    const swapped = client(
      { ...reports(5, "עודכן: 12:00:00, 03.11.2026"), author: { id: TICKET_AUTHOR } },
      { ...tickets(1, "עודכן לאחרונה: 03.11.2026, 12:00:00"), author: { id: AUTHOR } },
    );
    expect(await pollActivitySource(swapped, at)).toEqual({ read: 0, changed: 0 });
    expect(await prisma.activitySnapshot.count()).toBe(0);
  });

  it("the time comes from the edit, because the footers of the real tables are wrong", async () => {
    await settings(false);
    const edited = new Date("2026-11-03T18:31:06Z");
    await pollActivitySource(client(
      { ...reports(5, "עודכן: 19:31:46, 3.11.2026"), editedAt: edited },
      { ...tickets(1, "עודכן לאחרונה: 3.11.2026, 9:31:06"), editedAt: edited },
    ), at);
    const snaps = await prisma.activitySnapshot.findMany();
    expect(snaps.map((x) => +x.sourceUpdatedAt)).toEqual([+edited, +edited]);
  });

  it("an older frozen table from the same bot is not used", async () => {
    await settings(false);
    const newer = { ...reports(9, "עודכן: 12:00:00, 03.11.2026"), id: "new", editedAt: new Date("2026-11-03T10:00:00Z") };
    const older = { ...reports(2, "עודכן: 09:00:00, 30.10.2026"), id: "old", editedAt: new Date("2026-10-30T07:00:00Z") };
    const c = { channels: { fetch: async (id: string) => ({ isTextBased: () => true, messages: { fetch: async () => new Map(id === "cr" ? [["0", older], ["1", newer]] : [["0", { ...tickets(1, "x 03.11.2026"), editedAt: newer.editedAt }]]) } }) } } as unknown as Client;
    await pollActivitySource(c, at);
    expect((await prisma.activityEntry.findFirst({ where: { snapshot: { kind: "REPORTS" } } }))?.reports).toBe(9);
  });

  describe("manual reset, found by the numbers going down", () => {
    const THIRD = "100000000000000004";
    const FOURTH = "100000000000000005";
    const people = [TARGET, OTHER, THIRD, FOURTH];
    const repTable = (n: number, editedAt: Date, id = "r1") => ({
      id, author: { id: AUTHOR }, createdAt: editedAt, editedAt,
      embeds: [{
        title: "New Gamers | Reports / Questions Leaderboard",
        fields: [
          { name: "מקום", value: people.map((_, i) => i + 1).join("\n") },
          { name: "משתמש", value: people.map((p) => `<@${p}>`).join("\n") },
          { name: "R - Q", value: people.map(() => `${n} - 0`).join("\n") },
        ],
        footer: { text: "עודכן: 19:31:46, 1.11.2026" },
      }],
    });
    const ticTable = (n: number, editedAt: Date) => ({
      id: "t1", author: { id: TICKET_AUTHOR }, createdAt: editedAt, editedAt,
      embeds: [{ title: "New Gamers | Ticket Leaderboard (1/1)", description: people.map((p, i) => `${i + 1}. <@${p}> — ${n}`).join("\n"), fields: [], footer: { text: "עודכן לאחרונה: 1.11.2026, 9:31:06" } }],
    });
    const THU = new Date("2026-11-05T10:00:00Z");
    const SAT = new Date("2026-11-07T21:30:00Z");

    beforeEach(() => prisma.rankConfig.update({ where: { key: "helper" }, data: { minReports: 10, minTickets: 0 } }));

    it("both tables reset: the status comes from the week that ended", async () => {
      await settings(false);
      await pollActivitySource(client(repTable(10, THU), ticTable(5, THU)), THU);
      await prisma.staffMember.update({ where: { discordId: TARGET }, data: { activity: "INACTIVE" } });
      await pollActivitySource(client(repTable(0, SAT), ticTable(0, SAT)), SAT);
      const after = await prisma.staffMember.findUniqueOrThrow({ where: { discordId: TARGET } });
      expect(after.activity).toBe("ACTIVE");
      expect(await prisma.activityWeek.count({ where: { staff: { discordId: TARGET } } })).toBeGreaterThanOrEqual(1);
    });

    it("a new message after a reset gets the final numbers from the frozen one", async () => {
      await settings(false);
      await pollActivitySource(client(repTable(4, THU), ticTable(5, THU)), THU);
      const newMsg = repTable(0, SAT, "r2");
      const frozen = repTable(10, new Date(+SAT - 60_000), "r1");
      const c = { channels: { fetch: async (id: string) => ({ isTextBased: () => true, messages: { fetch: async () => new Map(id === "cr" ? [["0", newMsg], ["1", frozen]] : [["0", ticTable(0, SAT)]]) } }) } } as unknown as Client;
      await pollActivitySource(c, SAT);
      const week = await prisma.activityWeek.findFirstOrThrow({ where: { staff: { discordId: TARGET } }, orderBy: { weekStart: "asc" } });
      expect(week.reports).toBe(10);
    });

    it("dry run spots the reset without writing anything", async () => {
      await settings(true);
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      await pollActivitySource(client(repTable(10, THU), ticTable(5, THU)), THU);
      await pollActivitySource(client(repTable(0, SAT), ticTable(0, SAT)), SAT);
      const lines = log.mock.calls.map((c) => String(c[0]));
      log.mockRestore();
      expect(lines.some((l) => l.includes("REPORTS") && l.includes("RESET DETECTED"))).toBe(true);
      expect(await prisma.activitySnapshot.count()).toBe(0);
    });

    it("manual import is refused while the automatic read writes", async () => {
      await settings(false);
      await expect(importLeaderboardMessage(repTable(1, THU) as never, sys)).rejects.toThrow("אוטומטית");
    });
  });

  it("the same message read again writes nothing", async () => {
    await settings(false);
    const c = client(reports(5, "עודכן: 12:00:00, 03.11.2026"), tickets(1, "עודכן לאחרונה: 03.11.2026, 12:00:00"));
    await pollActivitySource(c, at);
    expect(await pollActivitySource(c, at)).toEqual({ read: 2, changed: 0 });
  });
});
