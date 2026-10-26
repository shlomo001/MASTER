import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import {
  expireMgmtWarnings, giveMgmtWarning, listMgmt, markMgmtRemoved, mgmtProfile, mgmtRoleOf, myMgmt, removeMgmtWarning,
  routeAudit, syncMgmtMembers, type Actor, type DiscordGateway, type RoleInfo,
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
