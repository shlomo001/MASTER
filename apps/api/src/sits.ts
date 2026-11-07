import type { Hono } from "hono";
import { prisma } from "@ng/db";
import { currentSitWeek, hideSitWatch, listSitWatches, memberSitHistory, MGMT_TAKER, NgError, sitWeek, sitWeeks } from "@ng/core";
import { displayNames } from "./admin.js";
import type { Deps } from "./app.js";
import type { Env } from "./http.js";

/** צפיות בסיטים: הלפרים שצפו ומי שלקח אותם, לפי שבוע. חוות הדעת רק כאן ובעמוד חבר הצוות להנהלה */
export function registerSits(app: Hono<Env>, deps: Deps) {
  app.get("/admin/sits", async (c) => {
    const q = c.req.query("week");
    if (q !== undefined && !(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(q) && !Number.isNaN(Date.parse(q)))) throw new NgError("שבוע לא תקין");
    const weekStart = q ? new Date(q) : await currentSitWeek();
    const [weeks, week, records, ranks] = await Promise.all([
      sitWeeks(), sitWeek(weekStart), listSitWatches({ weekStart }), prisma.rankConfig.findMany(),
    ]);
    const rankName = new Map<string, string>([...ranks.map((r) => [r.key, r.displayName] as const), [MGMT_TAKER, "הנהלה"]]);
    const names = await displayNames(deps, [
      ...week.helpers.map((h) => h.discordId), ...week.takers.flatMap((g) => g.rows.map((r) => r.discordId)),
      ...records.flatMap((r) => [r.takerId, r.helperId]),
    ]);
    const name = (id: string) => names.get(id) ?? null;
    return c.json({
      weeks, weekStart,
      helpers: week.helpers.map((h) => ({ ...h, name: name(h.discordId) })),
      takers: week.takers.map((g) => ({ rankKey: g.rankKey, rankName: rankName.get(g.rankKey) ?? g.rankKey, rows: g.rows.map((r) => ({ ...r, name: name(r.discordId) })) })),
      records: records.map((r) => ({
        id: r.id, number: r.number, takerId: r.takerId, takerName: name(r.takerId), takerRank: rankName.get(r.takerRank) ?? r.takerRank,
        helperId: r.helperId, helperName: name(r.helperId), sits: r.sits, opinion: r.opinion, createdAt: r.createdAt,
      })),
      // הסרה מהאתר: כמו בשיחות והדרכות, מפקח ומעלה והבעלים
      canHide: c.get("owner") || c.get("mgmtAdmin"),
    });
  });

  app.post("/admin/sits/:id/hide", async (c) => {
    if (!c.get("owner") && !c.get("mgmtAdmin")) return c.json({ error: "רק מפקח ומעלה יכול להסיר התפקדות מהאתר" }, 403);
    await hideSitWatch(c.get("actor"), c.req.param("id"));
    return c.json({ ok: true });
  });
}

/** הצפיות של חבר צוות לפי שבוע. opinions: חוות הדעת שנכתבו עליו (רק לעמוד ההנהלה) */
export async function sitProfile(deps: Deps, discordId: string, opinions: boolean) {
  const weeks = await memberSitHistory(discordId);
  if (!opinions) return { weeks };
  const rows = await listSitWatches({ helperId: discordId }, 10);
  const names = await displayNames(deps, rows.map((r) => r.takerId));
  return {
    weeks,
    opinions: rows.map((r) => ({ number: r.number, takerId: r.takerId, takerName: names.get(r.takerId) ?? null, sits: r.sits, opinion: r.opinion, createdAt: r.createdAt })),
  };
}
