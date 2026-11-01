import { describe, expect, it, vi } from "vitest";
import { allowedInDryRun, installDryRunGuard } from "../src/dryRunGuard.js";

/**
 * רשת ביטחון למצב Dry-Run: כל בקשה לדיסקורד עוברת כאן. מותר רק לקרוא, לענות למי שהפעיל פקודה
 * ולרשום את הפקודות. כל השאר (רולים, כינויים, ערוצים, הודעות, מחיקות, העפות) נחסם לפני שהוא יוצא.
 */
const APP = "1559635667678396568";

describe("dry-run guard", () => {
  it.each([
    ["GET", "/guilds/1/members/2", true],
    ["POST", "/interactions/123/tok/callback", true],
    ["PATCH", `/webhooks/${APP}/tok/messages/@original`, true],
    ["POST", `/webhooks/${APP}/tok`, true],
    ["PUT", `/applications/${APP}/guilds/1/commands`, true],
    ["PUT", "/guilds/1/members/2/roles/3", false],
    ["DELETE", "/guilds/1/members/2/roles/3", false],
    ["PATCH", "/guilds/1/members/2", false],
    ["DELETE", "/guilds/1/members/2", false],
    ["POST", "/guilds/1/channels", false],
    ["PATCH", "/channels/5", false],
    ["DELETE", "/channels/5", false],
    ["PUT", "/channels/5/permissions/6", false],
    ["POST", "/channels/5/messages", false],
    ["PATCH", "/channels/5/messages/7", false],
    ["POST", "/users/@me/channels", false],
    ["POST", "/channels/5/webhooks", false],
    ["POST", "/webhooks/999/othertoken", false],
    ["POST", "/guilds/1/roles", false],
  ])("%s %s → allowed: %s", (method, route, allowed) => {
    expect(allowedInDryRun(method, route, APP)).toBe(allowed);
  });

  it("blocked requests never reach Discord; allowed ones do", async () => {
    const sent: string[] = [];
    const rest = { queueRequest: vi.fn(async (r: { method: string; fullRoute: string }) => { sent.push(`${r.method} ${r.fullRoute}`); return "ok"; }) };
    installDryRunGuard(rest, APP, () => true);
    await expect(rest.queueRequest({ method: "DELETE", fullRoute: "/channels/5" })).rejects.toThrow("Dry-Run");
    await expect(rest.queueRequest({ method: "GET", fullRoute: "/channels/5" })).resolves.toBe("ok");
    expect(sent).toEqual(["GET /channels/5"]);
  });

  it("when dry run is off, everything passes", async () => {
    const rest = { queueRequest: vi.fn(async (_req: unknown) => "ok") };
    installDryRunGuard(rest, APP, () => false);
    await expect(rest.queueRequest({ method: "DELETE", fullRoute: "/channels/5" })).resolves.toBe("ok");
  });
});
