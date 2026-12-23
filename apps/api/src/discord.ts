import type { Config } from "./config.js";

/**
 * גישה לדיסקורד מה-API: רק קריאות REST (בלי חיבור קבוע).
 * פעולות שמשנות משהו בשרת הדיסקורד עוברות לבוט דרך התור.
 */
export interface DiscordApi {
  /** החלפת קוד ההתחברות בפרטי המשתמש */
  login(code: string, redirectUri: string): Promise<{ id: string; name: string; avatar: string | null }>;
  /** הרולים של משתמש בשרת, ושם התצוגה שלו. null אם הוא לא בשרת */
  member(userId: string): Promise<{ roles: string[]; displayName: string } | null>;
  /** משתמש דיסקורד לפי ID (גם מי שלא בשרת). null אם לא קיים */
  user(userId: string): Promise<{ id: string; name: string } | null>;
  /** רולים וערוצים בשרת, לבחירה בעמוד ההגדרות */
  roles(): Promise<{ id: string; name: string; position: number; managed: boolean }[]>;
  channels(): Promise<{ id: string; name: string; type: number; parentId: string | null }[]>;
  /** הערוצים של שרת מסוים. נזרק אם הבוט לא בשרת */
  channelsOf(guildId: string): Promise<{ id: string; name: string; type: number; parentId: string | null }[]>;
  /** הרולים של שרת מסוים. נזרק אם הבוט לא בשרת */
  rolesOf(guildId: string): Promise<{ id: string; name: string; position: number; managed: boolean }[]>;
  /** כל החברים של שרת מסוים (לתצוגה המקדימה של ההנהלה). נזרק אם הבוט לא בשרת או בלי הרשאת Server Members */
  membersOf(guildId: string): Promise<GuildMemberInfo[]>;
}

export interface GuildMemberInfo { id: string; name: string; roleIds: string[]; bot: boolean }

/** עד כמה חברים קוראים לתצוגה המקדימה (דיסקורד מחזיר 1000 בכל בקשה) */
const MAX_MEMBER_PAGES = 50;

const API = "https://discord.com/api/v10";
const TIMEOUT_MS = 8_000;
const ROLES_TTL_MS = 60_000;
/** מחכים ל-429 רק אם זה קצר. אחרת נכשלים מיד, ולא מחזיקים בקשה פתוחה */
const MAX_RETRY_WAIT_MS = 5_000;

export function restDiscord(cfg: Config, opts: { sleep?: (ms: number) => Promise<unknown> } = {}): DiscordApi {
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  /** כל קריאה עם timeout, וניסיון נוסף אחד אחרי 429 קצר */
  const send = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const go = () => fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const res = await go();
    if (res.status !== 429) return res;
    const wait = Number(res.headers.get("retry-after")) * 1000;
    if (!(wait >= 0) || wait > MAX_RETRY_WAIT_MS) return res;
    await sleep(wait);
    return go();
  };
  const bot = (path: string) => send(`${API}${path}`, { headers: { Authorization: `Bot ${cfg.botToken}` } });
  /** כמה בקשות במקביל לאותו דבר: קריאה אחת לדיסקורד */
  const shared = <T>(inFlight: Map<string, Promise<T>>, key: string, load: () => Promise<T>) => {
    const cur = inFlight.get(key);
    if (cur) return cur;
    const p = load().finally(() => inFlight.delete(key));
    inFlight.set(key, p);
    return p;
  };
  const memberCalls = new Map<string, Promise<{ roles: string[]; displayName: string } | null>>();
  type Role = { id: string; name: string; position: number; managed: boolean };
  const roleCalls = new Map<string, Promise<Role[]>>();
  let rolesCache: { at: number; roles: Role[] } | null = null;
  const json = async <T>(res: Response): Promise<T> => {
    if (!res.ok) throw new Error(`Discord ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.json() as Promise<T>;
  };
  const avatarUrl = (u: { id: string; avatar: string | null }) =>
    u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.${u.avatar.startsWith("a_") ? "gif" : "png"}?size=128` : null;

  return {
    async login(code, redirectUri) {
      const token = await json<{ access_token: string }>(await send(`${API}/oauth2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: cfg.appId, client_secret: cfg.clientSecret, grant_type: "authorization_code", code, redirect_uri: redirectUri,
        }),
      }));
      const u = await json<{ id: string; username: string; global_name: string | null; avatar: string | null }>(
        await send(`${API}/users/@me`, { headers: { Authorization: `Bearer ${token.access_token}` } }));
      return { id: u.id, name: u.global_name ?? u.username, avatar: avatarUrl(u) };
    },
    member(userId) {
      return shared(memberCalls, userId, async () => {
        const res = await bot(`/guilds/${cfg.guildId}/members/${userId}`);
        if (res.status === 404) return null;
        const m = await json<{ roles: string[]; nick: string | null; user: { username: string; global_name: string | null } }>(res);
        return { roles: m.roles, displayName: m.nick ?? m.user.global_name ?? m.user.username };
      });
    },
    async user(userId) {
      const res = await bot(`/users/${userId}`);
      if (res.status === 404 || res.status === 400) return null;
      const u = await json<{ id: string; username: string; global_name: string | null }>(res);
      return { id: u.id, name: u.global_name ?? u.username };
    },
    async roles() {
      if (rolesCache && Date.now() - rolesCache.at < ROLES_TTL_MS) return rolesCache.roles;
      return shared(roleCalls, "roles", async () => {
        try {
          const rs = await json<Role[]>(await bot(`/guilds/${cfg.guildId}/roles`));
          const roles = rs.map(({ id, name, position, managed }) => ({ id, name, position, managed }));
          rolesCache = { at: Date.now(), roles };
          return roles;
        } catch (e) {
          // רשימת הרולים כמעט לא משתנה: בתקלה עדיף הרשימה האחרונה
          if (rolesCache) return rolesCache.roles;
          throw e;
        }
      });
    },
    channels() {
      return this.channelsOf(cfg.guildId);
    },
    async rolesOf(guildId) {
      const rs = await json<Role[]>(await bot(`/guilds/${guildId}/roles`));
      return rs.map(({ id, name, position, managed }) => ({ id, name, position, managed }));
    },
    async membersOf(guildId) {
      type M = { roles: string[]; nick: string | null; user: { id: string; username: string; global_name: string | null; bot?: boolean } };
      const out: GuildMemberInfo[] = [];
      let after = "0";
      for (let page = 0; page < MAX_MEMBER_PAGES; page++) {
        const ms = await json<M[]>(await bot(`/guilds/${guildId}/members?limit=1000&after=${after}`));
        for (const m of ms) out.push({ id: m.user.id, name: m.nick ?? m.user.global_name ?? m.user.username, roleIds: m.roles, bot: !!m.user.bot });
        if (ms.length < 1000) return out;
        after = ms[ms.length - 1]!.user.id;
      }
      throw new Error("יותר מדי חברים בשרת לתצוגה מקדימה");
    },
    async channelsOf(guildId) {
      const cs = await json<{ id: string; name: string; type: number; parent_id: string | null }[]>(await bot(`/guilds/${guildId}/channels`));
      return cs.map((c) => ({ id: c.id, name: c.name, type: c.type, parentId: c.parent_id }));
    },
  };
}
