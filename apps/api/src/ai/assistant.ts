import type Anthropic from "@anthropic-ai/sdk";
import { AI_MODELS, type AiModel } from "@ng/core";
import { SYSTEM_PROMPT } from "./prompt.js";
import { AiQueryError, type QueryResult } from "./query.js";

/** רק מה שהלולאה צריכה מה-SDK. בבדיקות: Claude מדומה */
export type ClaudeClient = { messages: { stream: Anthropic["messages"]["stream"] } };

export interface Step {
  purpose: string;
  sql: string;
  rows?: number;
  truncated?: boolean;
  error?: string;
}

export interface AskEvents {
  text(delta: string): void;
  step(step: Step): void;
  /** הצעד האחרון הסתיים (עם תוצאה או שגיאה) */
  stepDone(step: Step): void;
}

export interface Usage { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; costUsd: number }

export interface AskInput {
  client: ClaudeClient;
  model: AiModel;
  /** השיחה עד עכשיו (טקסט בלבד), והשאלה החדשה עם שורת ההקשר */
  history: { question: string; answer: string }[];
  question: string;
  runQuery(sql: string): Promise<QueryResult>;
  events: AskEvents;
  /** לפני כל קריאה ל-Claude: false = לעצור (נגמר התקציב) */
  canContinue(spentSoFar: number): Promise<boolean>;
  signal?: AbortSignal;
}

export type StopWhy = "done" | "budget" | "rounds" | "refusal" | "max_tokens";

export const MAX_ROUNDS = 8;
/** כמה המודל חושב. ב-Haiku החשיבה כמעט בחינם, ובינונית משפרת שאלות עם כמה תנאים. במודלים היקרים: נמוכה */
const EFFORT: Record<AiModel, "low" | "medium"> = { "claude-haiku-5-5": "medium", "claude-sonnet-5-5": "low", "claude-opus-5-5": "low" };
const MAX_TOKENS = 8_000;
/** תוצאה ארוכה מזה מקוצרת לפני שהיא חוזרת ל-Claude (עולה כסף לכל טוקן) */
const MAX_RESULT_CHARS = 24_000;

const QUERY_TOOL: Anthropic.Tool = {
  name: "query",
  description: "Run one read-only PostgreSQL SELECT over the ai views described in the system prompt. Returns JSON: columns, rows (arrays), row_count, truncated.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      purpose: { type: "string", description: "What this query checks, in short Hebrew (shown to the user), e.g. \"מי לא עבר מינימום בשבועיים האחרונים\"" },
      sql: { type: "string", description: "One SELECT statement." },
    },
    required: ["purpose", "sql"],
    additionalProperties: false,
  },
};

export function costOf(model: AiModel, u: Anthropic.Usage): number {
  const p = AI_MODELS[model];
  return ((u.input_tokens ?? 0) * p.input + (u.output_tokens ?? 0) * p.output
    + (u.cache_read_input_tokens ?? 0) * p.cacheRead + (u.cache_creation_input_tokens ?? 0) * p.cacheWrite) / 1e6;
}

/**
 * שאלה אחת: Claude כותב שאילתות, מקבל תוצאות, וכותב תשובה. הטקסט נשלח תוך כדי (events.text).
 * הלולאה ידנית ולא Tool Runner, כדי לבדוק את התקציב לפני כל סיבוב ולספור את העלות של כל סיבוב.
 */
export async function ask(input: AskInput): Promise<{ usage: Usage; queries: number; stop: StopWhy }> {
  const usage: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 };
  const messages: Anthropic.MessageParam[] = [];
  for (const h of input.history.filter((x) => x.question.trim() && x.answer.trim())) {
    messages.push({ role: "user", content: h.question }, { role: "assistant", content: h.answer });
  }
  messages.push({ role: "user", content: input.question });
  let queries = 0;
  let wroteText = false;

  for (let round = 0; ; round++) {
    // אחרי MAX_ROUNDS סיבובים של שאילתות: עוד סיבוב אחד לתשובה, ואם גם בו ביקש שאילתה, עוד אחד אחרון
    if (round > MAX_ROUNDS + 1) return { usage, queries, stop: "rounds" };
    if (!(await input.canContinue(usage.costUsd))) return { usage, queries, stop: "budget" };

    const stream = input.client.messages.stream({
      model: input.model,
      max_tokens: MAX_TOKENS,
      // ההנחיה ותיאור הנתונים קבועים: נשמרים במטמון. השיחה עצמה: מטמון אוטומטי שזז קדימה
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      cache_control: { type: "ephemeral" },
      tools: [QUERY_TOOL],
      messages,
      output_config: { effort: EFFORT[input.model] },
    }, { signal: input.signal });
    let first = true;
    stream.on("text", (delta) => {
      // בין סיבובים: שורה ריקה, כדי שהטקסט של כל סיבוב יתחיל בפסקה חדשה
      if (first && wroteText) input.events.text("\n\n");
      first = false;
      wroteText = true;
      input.events.text(delta);
    });
    const message = await stream.finalMessage();
    const u = message.usage;
    usage.inputTokens += u.input_tokens ?? 0;
    usage.outputTokens += u.output_tokens ?? 0;
    usage.cacheReadTokens += u.cache_read_input_tokens ?? 0;
    usage.cacheWriteTokens += u.cache_creation_input_tokens ?? 0;
    usage.costUsd += costOf(input.model, u);

    if (message.stop_reason === "refusal") return { usage, queries, stop: "refusal" };
    const calls = message.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    if (message.stop_reason === "max_tokens") return { usage, queries, stop: "max_tokens" };
    if (!calls.length) return { usage, queries, stop: "done" };

    messages.push({ role: "assistant", content: message.content });
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const call of calls) {
      const args = call.input as { purpose?: unknown; sql?: unknown };
      const step: Step = { purpose: String(args.purpose ?? "").slice(0, 200), sql: String(args.sql ?? "") };
      input.events.step(step);
      if (call.name !== "query" || typeof args.sql !== "string") {
        step.error = "Unknown tool or missing sql.";
      } else if (round >= MAX_ROUNDS) {
        step.error = "Query limit reached for this question. Answer now with the data you already have.";
      } else {
        queries++;
        try {
          const r = await input.runQuery(args.sql);
          step.rows = r.rows.length;
          step.truncated = r.truncated;
          let content = JSON.stringify({ columns: r.columns, rows: r.rows, row_count: r.rows.length, truncated: r.truncated });
          if (content.length > MAX_RESULT_CHARS) {
            content = `${content.slice(0, MAX_RESULT_CHARS)}… (cut: the result is too long. Aggregate or select fewer columns.)`;
          }
          results.push({ type: "tool_result", tool_use_id: call.id, content });
          input.events.stepDone(step);
          continue;
        } catch (e) {
          if (!(e instanceof AiQueryError)) throw e;
          step.error = e.message;
        }
      }
      results.push({ type: "tool_result", tool_use_id: call.id, content: step.error, is_error: true });
      input.events.stepDone(step);
    }
    messages.push({ role: "user", content: results });
  }
}
