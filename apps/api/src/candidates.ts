import type { Hono } from "hono";
import { z } from "zod";
import {
  activeBlacklist, CANDIDATE_KINDS, CANDIDATE_MAX_IDS, CANDIDATE_MAX_IMAGE, CANDIDATE_MAX_TEXT, candidateBatch, candidateTemplate,
  listCandidateBatches, NgError, parseCandidateIds, saveCandidateImage, saveCandidateText, sendCandidateBatch, type CandidateKind,
} from "@ng/core";
import type { Deps } from "./app.js";
import { body, type Env } from "./http.js";

const kind = z.enum(CANDIDATE_KINDS);
const kindOf = (s: string): CandidateKind => kind.parse(s);
const ids = z.string().max(20_000);

/** כמה בדיקות מול דיסקורד במקביל (לא להציף את הטוקן של הבוט) */
const CONCURRENCY = 5;
async function mapLimited<T, R>(items: T[], fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  }));
  return out;
}

/**
 * הודעות למועמדים (/api/admin/candidates/*). כל הנתיבים בהרשאת "message" (routePerms.ts).
 * האתר לא שולח לדיסקורד: הוא רושם סבב, והבוט שולח אחד אחד.
 */
export function registerCandidates(app: Hono<Env>, deps: Deps) {
  /** מי ברשימה: שם, אם בשרת ואם חסום. שגיאה מול דיסקורד = "לא ידוע", ולא חוסם שליחה */
  const check = (list: string[]) => mapLimited(list, async (id) => {
    const [member, user, blocked] = await Promise.all([
      deps.discord.member(id).then((m) => m ?? false).catch(() => undefined),
      deps.discord.user(id).catch(() => null),
      activeBlacklist(id),
    ]);
    return {
      discordId: id,
      name: (member ? member.displayName : null) ?? user?.name ?? null,
      inServer: member === undefined ? null : !!member,
      blacklisted: !!blocked,
    };
  });

  app.get("/admin/candidates", async (c) => {
    const templates = await Promise.all(CANDIDATE_KINDS.map(async (k) => {
      const t = await candidateTemplate(k);
      return { kind: k, text: t.text, hasImage: !!t.image, imageVersion: +t.updatedAt };
    }));
    return c.json({ templates, batches: await listCandidateBatches(), limits: { text: CANDIDATE_MAX_TEXT, image: CANDIDATE_MAX_IMAGE, ids: CANDIDATE_MAX_IDS } });
  });

  app.get("/admin/candidates/templates/:kind/image", async (c) => {
    const t = await candidateTemplate(kindOf(c.req.param("kind")));
    if (!t.image || !t.imageType) return c.json({ error: "אין תמונה" }, 404);
    return c.body(new Uint8Array(t.image), 200, { "content-type": t.imageType, "cache-control": "private, max-age=300" });
  });

  app.put("/admin/candidates/templates/:kind", async (c) => {
    const b = await body(c, z.object({ text: z.string().max(CANDIDATE_MAX_TEXT, `הטקסט ארוך מדי (עד ${CANDIDATE_MAX_TEXT} תווים)`) }).strict());
    await saveCandidateText(c.get("actor"), kindOf(c.req.param("kind")), b.text.trim());
    return c.json({ ok: true });
  });

  // התמונה נשלחת כקובץ גולמי (לא JSON). מגבלת הגודל לנתיב הזה ב-app.ts
  app.put("/admin/candidates/templates/:kind/image", async (c) => {
    const k = kindOf(c.req.param("kind"));
    const type = (c.req.header("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    await saveCandidateImage(c.get("actor"), k, { bytes, type });
    return c.json({ ok: true });
  });

  app.delete("/admin/candidates/templates/:kind/image", async (c) => {
    await saveCandidateImage(c.get("actor"), kindOf(c.req.param("kind")), null);
    return c.json({ ok: true });
  });

  // תצוגה מקדימה: מי ברשימה, לפני השליחה
  app.post("/admin/candidates/check", async (c) => {
    const b = await body(c, z.object({ ids }).strict());
    const list = parseCandidateIds(b.ids);
    if (list.length > CANDIDATE_MAX_IDS) throw new NgError(`אפשר לשלוח לעד ${CANDIDATE_MAX_IDS} אנשים בכל פעם`);
    return c.json({ people: await check(list) });
  });

  app.post("/admin/candidates/send", async (c) => {
    const b = await body(c, z.object({ kind, ids, text: z.string().max(CANDIDATE_MAX_TEXT + 100), withImage: z.boolean() }).strict());
    const list = parseCandidateIds(b.ids);
    if (list.length > CANDIDATE_MAX_IDS) throw new NgError(`אפשר לשלוח לעד ${CANDIDATE_MAX_IDS} אנשים בכל פעם`);
    // הבדיקה נעשית שוב כאן: אי אפשר לסמוך על התצוגה המקדימה של הדפדפן
    const people = await check(list);
    const res = await sendCandidateBatch(c.get("actor"), {
      kind: b.kind, text: b.text, withImage: b.withImage,
      targets: people.map((p) => ({ discordId: p.discordId, inServer: p.inServer !== false })),
    });
    return c.json(res, 202);
  });

  app.get("/admin/candidates/batches/:id", async (c) => c.json(await candidateBatch(c.req.param("id"))));
}
