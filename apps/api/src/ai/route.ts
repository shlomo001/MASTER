import { randomBytes } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import type { Hono } from "hono";
import { z } from "zod";
import { prisma } from "@ng/db";
import { AI_MODELS, audit, DEFAULT_SETTINGS, getSettings, NgError, type AiModel } from "@ng/core";
import type { Deps } from "../app.js";
import { body, text, type Ctx, type Env } from "../http.js";
import { mgmtStanding } from "../mgmt.js";
import { ask, type ClaudeClient, type Step, type StopWhy } from "./assistant.js";
import { monthSpend, questionsToday } from "./budget.js";
import { contextLine } from "./prompt.js";
import type { AiDb, AiScope } from "./query.js";

/** העוזר בשרת: בלי מפתח או בלי משתמש מסד, הוא כבוי (והעמוד אומר מה חסר) */
export interface AiDeps {
  client: ClaudeClient | null;
  db: AiDb | null;
}

interface Job {
  id: string;
  owner: string;
  version: number;
  text: string;
  steps: Step[];
  done: boolean;
  error: string | null;
  note: string | null;
  costUsd: number;
  finishedAt: number | null;
  abort: AbortController;
  waiters: Set<() => void>;
}

const JOB_TTL_MS = 15 * 60_000;
const MAX_JOBS = 200;
/** כמה זמן בקשת המעקב מחכה לשינוי לפני שהיא חוזרת ריקה */
const WAIT_MS = 4_000;

const NOTES: Record<Exclude<StopWhy, "done">, string> = {
  budget: "התקציב החודשי של העוזר נגמר באמצע התשובה. אפשר להגדיל אותו בהגדרות.",
  rounds: "השאלה דרשה יותר מדי שאילתות. כדאי לפרק אותה לשאלות קטנות יותר.",
  refusal: "Claude לא ענה על השאלה הזו.",
  max_tokens: "התשובה ארוכה מדי ונקטעה. כדאי לבקש פחות פרטים.",
};

/** מה השואל רואה: לפי הדרגה שלו בצוות, ההנהלה וההרשאות. אותו כלל כמו באתר */
async function scopeOf(c: Ctx, deps: Deps) {
  const discordId = c.get("actor").id;
  const perms = c.get("perms");
  const staff = await prisma.staffMember.findUnique({ where: { discordId }, include: { rank: true } });
  const rankName = staff && staff.status !== "REMOVED" ? staff.rank.displayName : null;
  if (c.get("owner")) {
    const scope: AiScope = { discordId, allStaff: true, belowLevel: 1e6, mgmt: true, mgmtBelowPos: 1e6, talks: true, talkNeeds: true, blacklist: true, auditLog: true };
    return { scope, rankName, sees: "everything (owner)", seesHe: "הכול (בעלים)" };
  }
  const mgmtMember = c.get("mgmtMember");
  const mgmtAdmin = c.get("mgmtAdmin");
  const mgmt = mgmtMember || mgmtAdmin;
  const level = rankName ? staff!.rank.level : 0;
  const standing = mgmtAdmin ? await mgmtStanding(deps, discordId) : null;
  const scope: AiScope = {
    discordId,
    allStaff: mgmt,
    belowLevel: level,
    // אזור ההנהלה: מנהל קהילה ומעלה, רק על מי שהרול שלו נמוך משלו
    mgmt: mgmtAdmin,
    mgmtBelowPos: standing?.position ?? 0,
    // שיחות והדרכות: כל חבר הנהלה (כמו באתר)
    talks: mgmt,
    talkNeeds: perms.has("view") || perms.has("talks"),
    // רשימה שחורה ויומן פעולות: רק להנהלה, ורק עם ההרשאה
    blacklist: mgmt && (perms.has("blacklist") || perms.has("blacklist.lock")),
    auditLog: mgmt && perms.has("log"),
  };
  if (mgmt) return { scope, rankName, sees: "all staff members", seesHe: "כל הצוות" };
  if (!level) return { scope, rankName, sees: "nobody (not a staff member)", seesHe: "אף אחד (לא בצוות)" };
  const below = await prisma.rankConfig.findMany({ where: { level: { lt: level } }, orderBy: { level: "desc" } });
  const names = below.map((r) => r.displayName).join(", ");
  return below.length
    ? { scope, rankName, sees: `himself and staff of lower ranks only (${below.map((r) => r.key).join(", ")})`, seesHe: `את עצמך ואת מי שבדרגה נמוכה ממך (${names})` }
    : { scope, rankName, sees: "only himself (lowest rank)", seesHe: "רק את עצמך" };
}

export function registerAi(app: Hono<Env>, deps: Deps) {
  const ai = deps.ai ?? { client: null, db: null };
  const jobs = new Map<string, Job>();

  const missing = () => (!ai.client ? "חסר מפתח API של Claude בשרת (ANTHROPIC_API_KEY)" : !ai.db ? "חסר משתמש המסד של העוזר בשרת (AI_DATABASE_URL)" : null);
  const touch = (job: Job) => {
    job.version++;
    for (const w of job.waiters) w();
    job.waiters.clear();
  };
  const snapshot = (job: Job) => ({
    version: job.version, text: job.text, steps: job.steps, done: job.done, error: job.error, note: job.note, costUsd: job.costUsd,
  });
  const cleanup = () => {
    const now = Date.now();
    for (const [id, j] of jobs) if (j.finishedAt && now - j.finishedAt > JOB_TTL_MS) jobs.delete(id);
  };
  const running = (owner: string) => [...jobs.values()].some((j) => j.owner === owner && !j.done);
  const jobOf = (c: Ctx) => {
    const job = jobs.get(c.req.param("id") ?? "");
    // רק מי ששאל רואה את התשובה
    if (!job || job.owner !== c.get("actor").id) throw new NgError("השאלה לא נמצאה (אולי עבר יותר מדי זמן)", "NOT_FOUND");
    return job;
  };

  app.get("/admin/ai/status", async (c) => {
    const [s, spend, today, who] = await Promise.all([getSettings(), monthSpend(), questionsToday(c.get("actor").id), scopeOf(c, deps)]);
    const problem = missing() ?? (!s.ai.enabled ? "העוזר כבוי בהגדרות" : null);
    return c.json({
      available: !problem, problem, model: s.ai.model, modelLabel: AI_MODELS[s.ai.model]?.label ?? s.ai.model,
      sees: who.seesHe, today, dailyPerUser: s.ai.dailyPerUser,
      // הסכום החודשי: רק למי שרואה את מצב המערכת
      spend: c.get("perms").has("system") ? { usd: spend.usd, questions: spend.questions, monthlyUsd: s.ai.monthlyUsd } : null,
      budgetLeft: spend.usd < s.ai.monthlyUsd,
    });
  });

  app.post("/admin/ai/ask", async (c) => {
    const b = await body(c, z.object({
      question: text(1000),
      history: z.array(z.object({ question: z.string().max(1000), answer: z.string().max(8000) })).max(6).default([]),
    }));
    const problem = missing();
    if (problem) throw new NgError(problem, "CONFLICT");
    const s = await getSettings();
    if (!s.ai.enabled) throw new NgError("העוזר כבוי בהגדרות", "CONFLICT");
    const me = c.get("actor").id;
    if (running(me)) throw new NgError("כבר יש לך שאלה שעדיין נענית. אפשר לחכות לה או לעצור אותה", "CONFLICT");
    const [spend, today] = await Promise.all([monthSpend(), questionsToday(me)]);
    if (today >= s.ai.dailyPerUser) return c.json({ error: `הגעת למגבלה של ${s.ai.dailyPerUser} שאלות ביום. אפשר לשאול שוב מחר` }, 429);
    if (spend.usd >= s.ai.monthlyUsd) return c.json({ error: "התקציב החודשי של העוזר נגמר. הוא יתחדש ב-1 לחודש, או שאפשר להגדיל אותו בהגדרות" }, 429);

    const who = await scopeOf(c, deps);
    cleanup();
    if (jobs.size >= MAX_JOBS) throw new NgError("יותר מדי שאלות פתוחות כרגע. נסה שוב בעוד כמה דקות", "CONFLICT");
    const job: Job = {
      id: randomBytes(16).toString("hex"), owner: me, version: 0, text: "", steps: [], done: false,
      error: null, note: null, costUsd: 0, finishedAt: null, abort: new AbortController(), waiters: new Set(),
    };
    jobs.set(job.id, job);
    const model = (s.ai.model in AI_MODELS ? s.ai.model : DEFAULT_SETTINGS.ai.model) as AiModel;
    const question = `${contextLine({ name: c.get("user").name, discordId: me, rankName: who.rankName, sees: who.sees, now: new Date() })}\n\n${b.question}`;
    const actor = c.get("actor");

    // רץ ברקע. האתר שואל מה התקדם (GET /admin/ai/jobs/:id), כי תשובה ארוכה לא תמיד עוברת בבקשה אחת
    void (async () => {
      let stop: StopWhy | "error" | "cancelled" = "error";
      let usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 };
      try {
        const r = await ask({
          client: ai.client!, model, history: b.history, question,
          runQuery: (sql) => ai.db!.run(who.scope, sql),
          events: {
            text: (d) => { job.text += d; touch(job); },
            step: (st) => { job.steps.push(st); touch(job); },
            stepDone: () => touch(job),
          },
          canContinue: async (spent) => (await monthSpend()).usd + spent < s.ai.monthlyUsd,
          signal: job.abort.signal,
        });
        usage = r.usage;
        stop = r.stop;
        if (r.stop !== "done") job.note = NOTES[r.stop];
      } catch (e) {
        if (job.abort.signal.aborted) {
          stop = "cancelled";
          job.note = "נעצר.";
        } else {
          job.error = claudeError(e);
          console.error("[ai] question failed:", e instanceof Error ? e.message : e);
        }
      }
      job.costUsd = usage.costUsd;
      // העלות נרשמת גם כשנעצר או נכשל באמצע: הכסף כבר הוצא
      await prisma.aiUsage.create({ data: {
        discordId: me, model, ...usage, queries: job.steps.filter((x) => !x.error).length, ok: stop === "done",
      } }).catch((e: unknown) => console.error("[ai] usage not saved:", e));
      await audit(actor, "ai.ask", undefined, {
        question: b.question, model, stop, costUsd: Number(usage.costUsd.toFixed(4)),
        queries: job.steps.map((x) => ({ purpose: x.purpose, sql: x.sql.slice(0, 2000), rows: x.rows ?? null, error: x.error ?? null })),
      }).catch((e: unknown) => console.error("[ai] audit failed:", e));
      job.done = true;
      job.finishedAt = Date.now();
      touch(job);
    })();
    return c.json({ id: job.id }, 202);
  });

  // מעקב: מחכה עד שיש משהו חדש (או עד 4 שניות), ומחזיר את כל המצב
  app.get("/admin/ai/jobs/:id", async (c) => {
    const job = jobOf(c);
    const since = Number(c.req.query("v") ?? -1);
    if (!job.done && job.version <= since) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => { job.waiters.delete(done); resolve(); }, WAIT_MS);
        const done = () => { clearTimeout(t); resolve(); };
        job.waiters.add(done);
      });
    }
    return c.json(snapshot(job));
  });

  app.post("/admin/ai/jobs/:id/cancel", async (c) => {
    const job = jobOf(c);
    if (!job.done) job.abort.abort();
    return c.json({ ok: true });
  });
}

/** שגיאה של Claude, בעברית */
function claudeError(e: unknown): string {
  if (e instanceof Anthropic.APIError) {
    if (e.status === 401 || e.status === 403) return "מפתח ה-API של Claude לא תקין או בוטל. צריך לבדוק אותו בשרת";
    if (e.status === 429) return "יותר מדי בקשות ל-Claude כרגע. נסה שוב בעוד דקה";
    if (e.status === 529 || (e.status ?? 0) >= 500) return "Claude עמוס או לא זמין כרגע. נסה שוב בעוד כמה דקות";
    if (e.status === 400) return "Claude לא קיבל את הבקשה. ייתכן שנגמר הקרדיט בחשבון ה-API";
  }
  return "משהו השתבש בזמן התשובה. נסה שוב";
}
