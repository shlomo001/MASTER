import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import { createSession, seedRanks, updateSettings } from "@ng/core";
import { createApp } from "../src/app.js";
import type { DiscordApi } from "../src/discord.js";

const ORIGIN = "https://ng-staff-manager.netlify.app";
const MGR = "999999999999999999";
const SUP = "888888888888888888";
const boss = "100000000000000001";
const sup = "100000000000000007";
const cand = { a: "930459989838016592", b: "1276276799529291798", gone: "1410305844255526924", err: "1494002530747678730" };
const inGuild: Record<string, string[]> = { [boss]: [MGR], [sup]: [SUP], [cand.a]: [], [cand.b]: [] };

const discord: DiscordApi = {
  login: vi.fn(async () => ({ id: boss, name: "Boss", avatar: null })),
  member: vi.fn(async (u: string) => {
    if (u === cand.err) throw new Error("Discord 500");
    return u in inGuild ? { roles: inGuild[u]!, displayName: `Name${u.slice(-2)}` } : null;
  }),
  user: vi.fn(async (u: string) => ({ id: u, name: `user${u.slice(-2)}` })),
  roles: vi.fn(async () => [{ id: MGR, name: "Manager", position: 10, managed: false }, { id: SUP, name: "Sup", position: 5, managed: false }]),
  channels: vi.fn(async () => []),
  channelsOf: vi.fn(async () => []),
  rolesOf: vi.fn(async () => []),
  membersOf: vi.fn(async () => []),
};
const app = createApp({
  config: { appId: "APP", clientSecret: "s", botToken: "t", guildId: "g", webOrigins: [ORIGIN], cookieSecure: true, ownerIds: [boss] },
  discord,
});
process.env.MANAGER_ROLE_ID = MGR;

const as = async (who: string) => `ng_session=${await createSession({ discordId: who, name: "x", avatar: null })}`;
const headers = (cookie: string, extra: Record<string, string> = {}) => ({ "x-ng-csrf": "1", origin: ORIGIN, cookie, ...extra });
const get = (path: string, cookie: string) => app.request(`/api${path}`, { headers: { cookie } });
const send = (method: string, path: string, data: unknown, cookie: string) =>
  app.request(`/api${path}`, { method, headers: headers(cookie, { "content-type": "application/json" }), body: JSON.stringify(data) });
const upload = (bytes: Uint8Array<ArrayBuffer>, type: string, cookie: string) =>
  app.request("/api/admin/candidates/templates/training/image", { method: "PUT", headers: headers(cookie, { "content-type": type }), body: bytes });

async function reset() {
  for (const t of ["candidateBatch", "candidateTemplate", "pendingAction", "webSession", "auditLog", "blacklist", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
}
beforeEach(reset);
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("messages to candidates (website)", () => {
  it("templates: default 'accepted' text and image, editable", async () => {
    const c = await as(boss);
    const r = await (await get("/admin/candidates", c)).json() as { templates: { kind: string; text: string; hasImage: boolean }[] };
    expect(r.templates.find((t) => t.kind === "accepted")).toMatchObject({ hasImage: true });
    expect(r.templates.find((t) => t.kind === "accepted")!.text).toContain("New Gamers");
    const img = await get("/admin/candidates/templates/accepted/image", c);
    expect(img.headers.get("content-type")).toBe("image/png");
    expect((await send("PUT", "/admin/candidates/templates/training", { text: "הדרכה מחר" }, c)).status).toBe(200);
    expect((await get("/admin/candidates/templates/training/image", c)).status).toBe(404);
  });

  it("image upload: up to 5MB, images only; other requests keep the small limit", async () => {
    const c = await as(boss);
    expect((await upload(new Uint8Array(300_000), "image/png", c)).status).toBe(200);
    expect((await get("/admin/candidates/templates/training/image", c)).status).toBe(200);
    expect((await upload(new Uint8Array(10), "text/html", c)).status).toBe(400);
    expect((await upload(new Uint8Array(6 * 1024 * 1024), "image/png", c)).status).toBe(413);
    expect((await send("PUT", "/admin/candidates/templates/training", { text: "x".repeat(70_000) }, c)).status).toBe(413);
    expect((await app.request("/api/admin/candidates/templates/training/image", { method: "DELETE", headers: headers(c) })).status).toBe(200);
  });

  it("check and send: pasted list, not-in-server skipped, Discord error does not block", async () => {
    const c = await as(boss);
    const ids = `1. ${cand.a}\n${cand.b}\n${cand.gone}\n${cand.err}\n${cand.a}`;
    const chk = await (await send("POST", "/admin/candidates/check", { ids }, c)).json() as { people: { discordId: string; inServer: boolean | null }[] };
    expect(chk.people.map((p) => [p.discordId, p.inServer])).toEqual([[cand.a, true], [cand.b, true], [cand.gone, false], [cand.err, null]]);
    const res = await send("POST", "/admin/candidates/send", { kind: "accepted", ids, text: "ברוך הבא", withImage: true }, c);
    expect(res.status).toBe(202);
    const r = await res.json() as { id: string; queued: number; skipped: { discordId: string }[] };
    expect(r.queued).toBe(3);
    expect(r.skipped.map((s) => s.discordId)).toEqual([cand.gone]);
    expect(await prisma.pendingAction.count({ where: { kind: "candidate_dm" } })).toBe(3);
    const b = await (await get(`/admin/candidates/batches/${r.id}`, c)).json() as { messages: unknown[] };
    expect(b.messages.length).toBe(4);
  });

  it("only with the 'message' permission", async () => {
    await updateSettings({ permissions: { view: [MGR, SUP], message: [] } });
    const c = await as(sup);
    expect((await get("/admin/candidates", c)).status).toBe(403);
    expect((await send("POST", "/admin/candidates/send", { kind: "accepted", ids: cand.a, text: "x", withImage: false }, c)).status).toBe(403);
    expect((await upload(new Uint8Array(10), "image/png", c)).status).toBe(403);
  });
});
