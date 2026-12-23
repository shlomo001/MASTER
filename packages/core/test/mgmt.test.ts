import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import {
  DEFAULT_SETTINGS, expireMgmtWarnings, giveMgmtWarning, listMgmt, markMgmtRemoved, mgmtEntryOf, mgmtProfile, mgmtRoleBySelection, mgmtRoleOf,
  myMgmt, previewMgmtSync, removeMgmtWarning, routeAudit, syncMgmtMembers, type Actor, type DiscordGateway, type RoleInfo,
} from "../src/index.js";

const boss: Actor = { id: "100000000000000900", source: "WEB" };
const role = (id: string, position: number, managed = false): RoleInfo => ({ id, name: `r${id}`, position, managed });
// רולים: 2 = הלפר, 5 = אדמין ראשי (רול הדרגה הכי גבוה), 8 = Advisor, 12 = מנהל קהילה,
// 20 = Main Access (רול בוט שמתעלמים ממנו), 25 = בעלים (מוציא מההנהלה), 30 = רול מנוהל של בוט
const ROLES = [role("h", 2), role("sa", 5), role("adv", 8), role("cm", 12), role("main", 20), role("owner", 25), role("bot", 30, true)];
const OPTS = { ignored: ["main"], excluded: ["owner"] };
const NONE = { ignored: [], excluded: [] };
const RANKS = ["h", "sa"];

function gw(): DiscordGateway & { dms: { id: string; title?: string }[] } {
  const dms: { id: string; title?: string }[] = [];
  return {
    dms,
    syncMember: vi.fn(async () => ({ notes: [] })),
    dm: vi.fn(async (id: string, m: unknown) => { dms.push({ id, title: (m as { title?: string }).title }); return true; }),
    alert: vi.fn(async () => {}),
    report: vi.fn(async () => {}),
  };
}

const entry = (discordId: string, r: RoleInfo, name = discordId) => ({ discordId, name, role: { id: r.id, name: r.name, position: r.position } });

async function reset() {
  for (const t of ["auditLog", "mgmtMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
}
beforeEach(reset);
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("who is management", () => {
  it("top role above the highest rank role; ignored and bot roles do not count", () => {
    expect(mgmtRoleOf(["h", "adv"], ROLES, RANKS, NONE)?.id).toBe("adv");
    expect(mgmtRoleOf(["h", "sa"], ROLES, RANKS, NONE)).toBeNull();
    expect(mgmtRoleOf(["h", "main"], ROLES, RANKS, OPTS)).toBeNull();
    expect(mgmtRoleOf(["bot"], ROLES, RANKS, NONE)).toBeNull();
    expect(mgmtRoleOf(["adv"], ROLES, [], NONE)).toBeNull(); // בלי רולי דרגה מוגדרים
  });

  it("always shows the highest real role, skipping bot roles; owners are not management at all", () => {
    // רול בוט מעל: מוצג הרול האמיתי הכי גבוה שמתחתיו, לא רול הבוט
    expect(mgmtRoleOf(["adv", "cm", "main", "bot"], ROLES, RANKS, OPTS)?.id).toBe("cm");
    expect(mgmtRoleOf(["adv", "main"], ROLES, RANKS, OPTS)?.id).toBe("adv");
    // בעלים לא מופיעים בהנהלה, גם אם יש להם עוד רולים של הנהלה
    expect(mgmtRoleOf(["owner"], ROLES, RANKS, OPTS)).toBeNull();
    expect(mgmtRoleOf(["owner", "cm", "main"], ROLES, RANKS, OPTS)).toBeNull();
  });
});

describe("sync and rank history", () => {
  it("joined, changed top role, left: all recorded; history kept", async () => {
    await syncMgmtMembers([entry("u1", ROLES[2]!), entry("u2", ROLES[3]!)]);
    await syncMgmtMembers([entry("u1", ROLES[3]!), entry("u2", ROLES[3]!)]);
    await markMgmtRemoved("u2");
    const p = await mgmtProfile("u1");
    expect(p.topRoleId).toBe("cm");
    expect(p.history.map((h) => [h.fromRoleName, h.toRoleName])).toEqual([["radv", "rcm"], [null, "radv"]]);
    const u2 = await mgmtProfile("u2");
    expect(u2.status).toBe("REMOVED");
    expect(u2.history[0]).toMatchObject({ fromRoleName: "rcm", toRoleName: null });
    expect((await listMgmt()).map((m) => m.discordId)).toEqual(["u1"]);
  });

  it("refuses to mark many as left at once (member list did not load)", async () => {
    await syncMgmtMembers(Array.from({ length: 8 }, (_, i) => entry(`m${i}`, ROLES[2]!)));
    await expect(syncMgmtMembers([])).rejects.toThrow(/לא נמצאו/);
    expect((await listMgmt()).length).toBe(8);
  });
});

describe("management by roles picked in the second server", () => {
  // בשרת השני: "s-cm" ו-"s-adv" נבחרו כהנהלה, "s-owner" מוציא מההנהלה
  const SECOND = [role("s-member", 1), role("s-adv", 4), role("s-cm", 9), role("s-owner", 15)];
  const cfg = { ...DEFAULT_SETTINGS.mgmt, source: "second" as const, secondRoleIds: ["s-adv", "s-cm"], secondExcludedRoleIds: ["s-owner"] };
  const view = { roles: SECOND, everyoneId: "g2", rankRoleIds: [] };

  it("a picked role makes you management; the shown rank is your highest picked role; excluded roles win", () => {
    expect(mgmtRoleBySelection(["s-member", "s-adv"], SECOND, cfg.secondRoleIds, cfg.secondExcludedRoleIds)?.id).toBe("s-adv");
    expect(mgmtRoleBySelection(["s-adv", "s-cm"], SECOND, cfg.secondRoleIds, cfg.secondExcludedRoleIds)?.id).toBe("s-cm");
    expect(mgmtRoleBySelection(["s-member"], SECOND, cfg.secondRoleIds, cfg.secondExcludedRoleIds)).toBeNull();
    expect(mgmtRoleBySelection(["s-cm", "s-owner"], SECOND, cfg.secondRoleIds, cfg.secondExcludedRoleIds)).toBeNull();
  });

  it("the source setting decides which rule is used; bots never count", () => {
    const m = { id: "u1", name: "n", roleIds: ["s-cm"], bot: false };
    expect(mgmtEntryOf(m, view, cfg)?.role.id).toBe("s-cm");
    expect(mgmtEntryOf({ ...m, bot: true }, view, cfg)).toBeNull();
    // אותו אדם במצב השרת הראשי: אין רולי דרגה, אז אין "מעל הצוות"
    expect(mgmtEntryOf(m, view, DEFAULT_SETTINGS.mgmt)).toBeNull();
  });

  it("preview shows who joins, changes and leaves without changing anything", async () => {
    await syncMgmtMembers([entry("stay", ROLES[2]!), entry("move", ROLES[2]!), entry("gone", ROLES[3]!, "Gone")]);
    const p = await previewMgmtSync([entry("stay", ROLES[2]!), entry("move", ROLES[3]!), entry("new", ROLES[3]!, "New")]);
    expect(p.staying).toBe(1);
    expect(p.joining).toEqual([{ discordId: "new", name: "New", roleName: "rcm" }]);
    expect(p.changing).toEqual([{ discordId: "move", name: "move", roleName: "rcm", fromRoleName: "radv" }]);
    expect(p.leaving).toEqual([{ discordId: "gone", name: "Gone", roleName: "rcm" }]);
    expect((await listMgmt()).map((m) => m.discordId).sort()).toEqual(["gone", "move", "stay"]);
  });

  it("an intended switch may move many people at once, but an empty list never removes everyone", async () => {
    await syncMgmtMembers(Array.from({ length: 8 }, (_, i) => entry(`m${i}`, ROLES[2]!)));
    await expect(syncMgmtMembers([], new Date(), { allowMassChange: true })).rejects.toThrow(/לא נמצאו/);
    const r = await syncMgmtMembers([entry("x", ROLES[3]!)], new Date(), { allowMassChange: true });
    expect(r).toMatchObject({ joined: 1, removed: 8 });
    // יצאו, אבל הרישום שלהם נשמר
    expect((await mgmtProfile("m0")).status).toBe("REMOVED");
  });
});

describe("management warnings", () => {
  it("give: default expiry by type, DM only, never routed to a Discord channel", async () => {
    const g = gw();
    await syncMgmtMembers([entry("u1", ROLES[2]!)]);
    const w = await giveMgmtWarning(boss, "u1", { reason: "איחור לשיחה" }, g);
    expect(w.expiresAt).not.toBeNull();
    expect(g.dms).toEqual([{ id: "u1", title: "⚠️ נרשמה לך אזהרה (הנהלה)" }]);
    expect(g.alert).not.toHaveBeenCalled();
    const log = await prisma.auditLog.findFirst({ where: { action: "mgmt.warn.give" } });
    expect(routeAudit(log!, {})).toBeNull();
    expect((await listMgmt())[0]).toMatchObject({ activeWarnings: 1, score: 1 });
  });

  it("not to yourself; remove with reason; expire on date", async () => {
    const g = gw();
    await syncMgmtMembers([entry("u1", ROLES[2]!), entry(boss.id, ROLES[3]!)]);
    await expect(giveMgmtWarning(boss, boss.id, { reason: "x" })).rejects.toThrow(/עצמך/);
    const a = await giveMgmtWarning(boss, "u1", { reason: "א", expiresAt: new Date(Date.now() + 86_400_000) });
    const b = await giveMgmtWarning(boss, "u1", { reason: "ב", type: "DOUBLE", expiresAt: null });
    await removeMgmtWarning(boss, b.id, "טעות", g);
    expect(g.dms.at(-1)?.title).toContain("הוסרה");
    const expired = await expireMgmtWarnings(g, new Date(Date.now() + 2 * 86_400_000));
    expect(expired.map((w) => w.id)).toEqual([a.id]);
    expect(g.dms.at(-1)?.title).toContain("תוקף");
    const p = await mgmtProfile("u1");
    expect(p.active).toHaveLength(0);
    expect(p.past.map((w) => w.removeWhy).sort()).toEqual(["expired", "טעות"]);
  });

  it("my area: only my warnings, without who gave or removed them", async () => {
    await syncMgmtMembers([entry("u1", ROLES[2]!), entry("u2", ROLES[2]!)]);
    await giveMgmtWarning(boss, "u1", { reason: "שלי" });
    await giveMgmtWarning(boss, "u2", { reason: "של מישהו אחר" });
    const mine = await myMgmt("u1");
    expect(mine?.active.map((w) => w.reason)).toEqual(["שלי"]);
    const json = JSON.stringify(mine);
    expect(json).not.toContain(boss.id);
    expect(json).not.toContain("של מישהו אחר");
    expect(await myMgmt("nobody")).toBeNull();
  });
});
