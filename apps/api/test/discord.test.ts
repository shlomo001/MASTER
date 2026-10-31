import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { restDiscord } from "../src/discord.js";
import type { Config } from "../src/config.js";

/** קריאות לדיסקורד: timeout, 429, בלי קריאות כפולות, ורשימת רולים גם בתקלה. */
const cfg = { botToken: "t", guildId: "g", appId: "a", clientSecret: "s", webOrigins: [], cookieSecure: true, ownerIds: [] } as Config;
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
const memberBody = { roles: ["r1"], nick: "n", user: { username: "u", global_name: null } };
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("REST calls to Discord", () => {
  it("every call has a timeout", async () => {
    fetchMock.mockResolvedValue(json(memberBody));
    await restDiscord(cfg).member("1");
    expect(fetchMock.mock.calls[0]![1]!.signal).toBeInstanceOf(AbortSignal);
  });

  it("the same member requested in parallel is one call", async () => {
    fetchMock.mockImplementation(async () => json(memberBody));
    const d = restDiscord(cfg);
    const [a, b, c] = await Promise.all([d.member("1"), d.member("1"), d.member("1")]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
    expect(c?.displayName).toBe("n");
  });

  it("a short 429 waits and retries once", async () => {
    fetchMock.mockResolvedValueOnce(json({}, 429, { "retry-after": "1" })).mockResolvedValueOnce(json(memberBody));
    const sleep = vi.fn(async () => undefined);
    expect((await restDiscord(cfg, { sleep }).member("1"))?.displayName).toBe("n");
    expect(sleep).toHaveBeenCalledWith(1000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("a long 429 fails right away, without holding the request", async () => {
    fetchMock.mockResolvedValue(json({}, 429, { "retry-after": "60" }));
    const sleep = vi.fn(async () => undefined);
    await expect(restDiscord(cfg, { sleep }).member("1")).rejects.toThrow("429");
    expect(sleep).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("roles are cached, and the last list is used when Discord fails", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const roles = [{ id: "r", name: "n", position: 1, managed: false, extra: "x" }];
      fetchMock.mockImplementation(async () => json(roles));
      const d = restDiscord(cfg);
      await d.roles();
      await d.roles();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      vi.setSystemTime(Date.now() + 61_000);
      fetchMock.mockImplementation(async () => { throw new Error("network"); });
      expect(await d.roles()).toEqual([{ id: "r", name: "n", position: 1, managed: false }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("roles fail when there is nothing to fall back on; a missing member is null", async () => {
    fetchMock.mockImplementationOnce(async () => { throw new Error("network"); });
    await expect(restDiscord(cfg).roles()).rejects.toThrow("network");
    fetchMock.mockResolvedValueOnce(json({}, 404));
    expect(await restDiscord(cfg).member("1")).toBeNull();
  });
});
