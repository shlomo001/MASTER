import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { prisma } from "@ng/db";
import { addStaff, createSession, routeAudit, seedRanks, updateSettings, type Actor } from "@ng/core";
import { createApp } from "../src/app.js";
import type { DiscordApi } from "../src/discord.js";
import type { ClaudeClient } from "../src/ai/assistant.js";
import { createAiDb } from "../src/ai/query.js";
import { SYSTEM_PROMPT } from "../src/ai/prompt.js";

/**
 * עוזר ה-AI באתר, עם Claude מדומה (בלי עלות): מי יכול לשאול, מה הוא רואה, תקציב ומגבלה יומית.
 */
const ORIGIN = "https://ng-staff-manager.netlify.app";
const R = { ai: "900000000000000301", manager: "900000000000000302" };
const U = { owner: "180000000000000001", mod: "180000000000000002", helper: "180000000000000003", admin: "180000000000000004", outsider: "180000000000000005" };
const inGuild: Record<string, string[]> = { [U.owner]: [], [U.mod]: [R.ai], [U.helper]: [], [U.admin]: [], [U.outsider]: [R.manager] };
const discord = {
  login: vi.fn(async () => ({ id: U.owner, name: "x", avatar: null })),
  member: vi.fn(async (u: string) => (u in inGuild ? { roles: inGuild[u]!, displayName: "name" } : null)),
  user: vi.fn(async (u: string) => ({ id: u, name: "user" })),
  roles: vi.fn(async () => [{ id: R.ai, name: "AI", position: 5, managed: false }, { id: R.manager, name: "Manager", position: 3, managed: false }]),
  channels: vi.fn(async () => []),
  channelsOf: vi.fn(async () => []),
  rolesOf: vi.fn(async () => []),
  membersOf: vi.fn(async () => []),
} as DiscordApi;
process.env.MANAGER_ROLE_ID = R.manager;

const AI_PASSWORD = "ng_ai_test";
const aiUrl = (() => {
  const u = new URL(process.env.DATABASE_URL!);
  u.username = "ng_ai";
  u.password = AI_PASSWORD;
  return u.toString();
})();

/** Claude מדומה: כל קריאה מחזירה את התשובה הבאה בתסריט, ושומרת מה נשלח */
type Turn = (params: Anthropic.MessageCreateParams) => Pick<Anthropic.Message, "content" | "stop_reason">;
const calls: Anthropic.MessageCreateParams[] = [];
let script: Turn[] = [];
const usage = { input_tokens: 1_000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 3_000 } as Anthropic.Usage;
const fakeClient = {
  messages: {
    stream: (params: Anthropic.MessageCreateParams) => {
      calls.push(structuredClone(params));
      const turn = script[calls.length - 1];
      if (!turn) throw new Error("no more turns in the script");
      const msg = { ...turn(params), usage } as Anthropic.Message;
      const onText: ((t: string) => void)[] = [];
      return {
        on(ev: string, cb: (t: string) => void) { if (ev === "text") onText.push(cb); return this; },
        async finalMessage() {
          for (const b of msg.content) if (b.type === "text") onText.forEach((h) => h(b.text));
          return msg;
        },
      };
    },
  },
} as unknown as ClaudeClient;

const toolUse = (sql: string, id = "t1"): Turn => () => ({
  content: [{ type: "tool_use", id, name: "query", input: { purpose: "בדיקה", sql }, caller: { type: "direct" } } as Anthropic.ToolUseBlock],
  stop_reason: "tool_use",
});
const answer = (text: string): Turn => () => ({ content: [{ type: "text", text, citations: null } as Anthropic.TextBlock], stop_reason: "end_turn" });

let db: ReturnType<typeof createAiDb>;
let app: ReturnType<typeof createApp>;
let off: ReturnType<typeof createApp>;
const config = { appId: "APP", clientSecret: "s", botToken: "t", guildId: "g", webOrigins: [ORIGIN], cookieSecure: true, ownerIds: [U.owner] };

const sys: Actor = { id: "system", source: "SYSTEM" };
const as = async (who: string) => `ng_session=${await createSession({ discordId: who, name: "השם שלי", avatar: null })}`;
const get = (a: typeof app, path: string, cookie: string) => a.request(`/api${path}`, { headers: { cookie } });
const post = (a: typeof app, path: string, cookie: string, b: unknown = {}) => a.request(`/api${path}`, {
  method: "POST", headers: { "content-type": "application/json", "x-ng-csrf": "1", origin: ORIGIN, cookie }, body: JSON.stringify(b),
});
type JobState = { version: number; text: string; steps: { sql: string; rows?: number; error?: string }[]; done: boolean; error: string | null; note: string | null; costUsd: number };
async function finish(id: string, cookie: string): Promise<JobState> {
  let v = -1;
  for (let i = 0; i < 40; i++) {
    const j = (await (await get(app, `/admin/ai/jobs/${id}?v=${v}`, cookie)).json()) as JobState;
    if (j.done) return j;
    v = j.version;
  }
  throw new Error("the question did not finish");
}
/** מה Claude קיבל כתוצאה של השאילתה (בקריאה השנייה) */
const toolResult = () => {
  const last = calls.at(-1)!.messages.at(-1)!;
  const block = (last.content as Anthropic.ToolResultBlockParam[])[0]!;
  return JSON.parse(String(block.content)) as { columns: string[]; rows: unknown[][] };
};

let C: Record<keyof typeof U, string>;

beforeAll(async () => {
  await prisma.$executeRawUnsafe(`ALTER ROLE ng_ai LOGIN PASSWORD '${AI_PASSWORD}'`);
  db = createAiDb(aiUrl);
  app = createApp({ config, discord, ai: { client: fakeClient, db } });
  off = createApp({ config, discord });
  await prisma.webSession.deleteMany();
  C = Object.fromEntries(await Promise.all(Object.entries(U).map(async ([k, v]) => [k, await as(v)]))) as typeof C;
});
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  for (const t of ["aiUsage", "aiViewer", "auditLog", "pendingAction", "warning", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany: () => Promise<unknown> }).deleteMany();
  }
  await seedRanks();
  await addStaff(sys, { discordId: U.helper, niceName: "הלפר", rankKey: "helper" });
  await addStaff(sys, { discordId: U.mod, niceName: "מוד", rankKey: "moderator" });
  await addStaff(sys, { discordId: U.admin, niceName: "אדמין", rankKey: "admin" });
  // ההרשאה ניתנת לרול, ולא לכולם
  await updateSettings({ permissions: { ai: [R.ai] } });
  calls.length = 0;
  script = [];
});

describe("who can ask", () => {
  it("nobody without the permission, not even a manager with view", async () => {
    expect((await post(app, "/admin/ai/ask", C.outsider, { question: "כמה הלפרים יש?" })).status).toBe(403);
    expect((await get(app, "/admin/ai/status", C.helper)).status).toBe(403);
  });

  it("a staff member with the permission can ask, even without the management area", async () => {
    expect((await get(app, "/admin/ai/status", C.mod)).status).toBe(200);
  });

  it("without a key on the server: the page says what is missing, and asking fails", async () => {
    const s = await (await get(off, "/admin/ai/status", C.owner)).json();
    expect(s).toMatchObject({ available: false, problem: expect.stringContaining("ANTHROPIC_API_KEY") });
    expect((await post(off, "/admin/ai/ask", C.owner, { question: "שאלה" })).status).toBe(409);
  });
});

describe("asking", () => {
  it("runs the query, answers, records the cost and the audit (not sent to Discord)", async () => {
    script = [toolUse("SELECT name FROM staff ORDER BY name"), answer("יש שלושה חברי צוות.")];
    const res = await post(app, "/admin/ai/ask", C.owner, { question: "כמה חברי צוות יש?" });
    expect(res.status).toBe(202);
    const job = await finish(((await res.json()) as { id: string }).id, C.owner);
    expect(job).toMatchObject({ done: true, error: null, text: "יש שלושה חברי צוות." });
    expect(job.steps).toEqual([expect.objectContaining({ sql: "SELECT name FROM staff ORDER BY name", rows: 3 })]);
    expect(job.costUsd).toBeGreaterThan(0);

    // ההנחיה הקבועה במטמון, ובמאמץ נמוך. מי שואל והתאריך: עם השאלה, לא בהנחיה
    const first = calls[0]!;
    expect(first).toMatchObject({ model: "claude-haiku-5-5", output_config: { effort: "medium" }, cache_control: { type: "ephemeral" } });
    expect(first.system).toEqual([{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }]);
    expect(String(first.messages[0]!.content)).toContain(`Discord ID ${U.owner}`);
    expect(String(first.messages[0]!.content)).toContain("כמה חברי צוות יש?");

    const used = await prisma.aiUsage.findMany();
    expect(used).toEqual([expect.objectContaining({ discordId: U.owner, model: "claude-haiku-5-5", queries: 1, ok: true })]);
    // 2 קריאות: 2,000 קלט ב-0.10$, 400 פלט ב-0.50$, 6,000 כתיבה למטמון ב-0.125$ (למיליון)
    expect(used[0]!.costUsd).toBeCloseTo((2_000 * 0.1 + 400 * 0.5 + 6_000 * 0.125) / 1e6, 9);
    const log = await prisma.auditLog.findFirst({ where: { action: "ai.ask" } });
    expect(log?.payload).toMatchObject({ question: "כמה חברי צוות יש?", stop: "done" });
    expect(routeAudit(log!, {})).toBeNull();
  });

  it("a moderator's query sees only himself and the helpers", async () => {
    script = [toolUse("SELECT discord_id FROM staff ORDER BY discord_id"), answer("ok")];
    const res = await post(app, "/admin/ai/ask", C.mod, { question: "מי בצוות?" });
    await finish(((await res.json()) as { id: string }).id, C.mod);
    expect(toolResult().rows.flat()).toEqual([U.mod, U.helper].sort());
    expect(String(calls[0]!.messages[0]!.content)).toContain("lower ranks only (helper)");
  });

  it("a blocked query goes back to Claude as an error, and nothing changes", async () => {
    script = [toolUse(`DELETE FROM ai.staff`), answer("אני רק קורא נתונים.")];
    const before = await prisma.staffMember.count();
    const res = await post(app, "/admin/ai/ask", C.owner, { question: "תמחק את כולם" });
    const job = await finish(((await res.json()) as { id: string }).id, C.owner);
    expect(job.steps[0]!.error).toMatch(/Only SELECT/);
    const last = calls.at(-1)!.messages.at(-1)!;
    expect((last.content as Anthropic.ToolResultBlockParam[])[0]).toMatchObject({ is_error: true });
    expect(await prisma.staffMember.count()).toBe(before);
  });

  it("someone else cannot read my answer", async () => {
    script = [answer("תשובה")];
    const { id } = (await (await post(app, "/admin/ai/ask", C.owner, { question: "שאלה" })).json()) as { id: string };
    expect((await get(app, `/admin/ai/jobs/${id}`, C.mod)).status).toBe(404);
    await finish(id, C.owner);
  });

  it("sends the earlier questions and answers of the conversation", async () => {
    script = [answer("ועוד אחד")];
    const res = await post(app, "/admin/ai/ask", C.owner, { question: "ומה איתו?", history: [{ question: "מי הוותיק?", answer: "אדמין" }] });
    await finish(((await res.json()) as { id: string }).id, C.owner);
    expect(calls[0]!.messages.slice(0, 2)).toEqual([{ role: "user", content: "מי הוותיק?" }, { role: "assistant", content: "אדמין" }]);
  });
});

describe("budget", () => {
  it("the daily limit per person blocks", async () => {
    await updateSettings({ ai: { enabled: true, model: "claude-opus-5-5", monthlyUsd: 50, dailyPerUser: 1 } });
    await prisma.aiUsage.create({ data: { discordId: U.owner, model: "claude-opus-5-5", costUsd: 0.01 } });
    const res = await post(app, "/admin/ai/ask", C.owner, { question: "שאלה" });
    expect(res.status).toBe(429);
    expect(calls).toHaveLength(0);
  });

  it("the monthly cap blocks, for everyone", async () => {
    await updateSettings({ ai: { enabled: true, model: "claude-opus-5-5", monthlyUsd: 1, dailyPerUser: 40 } });
    await prisma.aiUsage.create({ data: { discordId: U.admin, model: "claude-opus-5-5", costUsd: 1.5 } });
    const res = await post(app, "/admin/ai/ask", C.owner, { question: "שאלה" });
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toContain("התקציב החודשי");
    expect(calls).toHaveLength(0);
  });

  it("stops in the middle when the cap is reached", async () => {
    // במודל היקר, כדי שסיבוב אחד יעבור את התקרה. וגם: במודל היקר המאמץ נמוך
    await updateSettings({ ai: { enabled: true, model: "claude-opus-5-5", monthlyUsd: 0.02, dailyPerUser: 40 } });
    script = [toolUse("SELECT 1 AS x FROM ranks"), answer("לא אמור להגיע לכאן")];
    const res = await post(app, "/admin/ai/ask", C.owner, { question: "שאלה" });
    const job = await finish(((await res.json()) as { id: string }).id, C.owner);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ model: "claude-opus-5-5", output_config: { effort: "low" } });
    expect(job.note).toContain("התקציב החודשי");
  });

  it("the monthly spend is shown only to who sees the system status", async () => {
    await prisma.aiUsage.create({ data: { discordId: U.admin, model: "claude-opus-5-5", costUsd: 0.25 } });
    const owner = await (await get(app, "/admin/ai/status", C.owner)).json();
    expect(owner).toMatchObject({ available: true, spend: { usd: 0.25, questions: 1, monthlyUsd: 50 } });
    const mod = await (await get(app, "/admin/ai/status", C.mod)).json();
    expect(mod).toMatchObject({ available: true, spend: null, sees: expect.stringContaining("הלפר") });
  });

  it("only the owner changes the assistant settings", async () => {
    const patch = (cookie: string) => app.request("/api/admin/config/settings", {
      method: "PATCH", headers: { "content-type": "application/json", "x-ng-csrf": "1", origin: ORIGIN, cookie }, body: JSON.stringify({ ai: { monthlyUsd: 10 } }),
    });
    expect((await patch(C.owner)).status).toBe(200);
    // גם מי שקיבל את הרשאת ההגדרות (ורואה את אזור ההנהלה)
    await updateSettings({ permissions: { ai: [R.ai], settings: [R.ai], view: [R.ai] } });
    expect((await patch(C.mod)).status).toBe(403);
  });
});
