import { afterEach, describe, expect, it, vi } from "vitest";
import { redactTokens, reportError } from "../src/errors.js";

/** טוקן של webhook לא נכנס ללוג, גם כשדיסקורד מחזיר שגיאה עם כתובת הקריאה. */
const TOKEN = "aB3_dE-fGhIjKlMnOpQrStUvWxYz0123456789";
const URL = `https://discord.com/api/v10/webhooks/123456789012345678/${TOKEN}`;

afterEach(() => { vi.restoreAllMocks(); });

describe("tokens in logs", () => {
  it("hides webhook and interaction tokens and keeps the rest", () => {
    expect(redactTokens(`POST ${URL}?wait=true failed`)).toBe("POST https://discord.com/api/v10/webhooks/123456789012345678/***?wait=true failed");
    expect(redactTokens(`/interactions/123456789012345678/${TOKEN}/callback`)).toBe("/interactions/123456789012345678/***/callback");
    expect(redactTokens("Missing Permissions /channels/5")).toBe("Missing Permissions /channels/5");
  });

  it("a Discord error with the call's address does not reach the log with its token", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const err = Object.assign(new Error(`failed ${URL}`), { url: URL, requestBody: { json: {} } });
    await reportError("בדיקה", err);
    const printed = log.mock.calls.flat().join(" ");
    expect(printed).toContain("/webhooks/123456789012345678/***");
    expect(printed).not.toContain(TOKEN);
  });
});
