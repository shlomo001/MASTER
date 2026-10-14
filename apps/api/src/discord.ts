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
}

const API = "https://discord.com/api/v10";

export function restDiscord(cfg: Config): DiscordApi {
  const bot = (path: string) => fetch(`${API}${path}`, { headers: { Authorization: `Bot ${cfg.botToken}` } });
  const json = async <T>(res: Response): Promise<T> => {
    if (!res.ok) throw new Error(`Discord ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.json() as Promise<T>;
  };
  const avatarUrl = (u: { id: string; avatar: string | null }) =>
    u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.${u.avatar.startsWith("a_") ? "gif" : "png"}?size=128` : null;

  return {
    async login(code, redirectUri) {
      const token = await json<{ access_token: string }>(await fetch(`${API}/oauth2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: cfg.appId, client_secret: cfg.clientSecret, grant_type: "authorization_code", code, redirect_uri: redirectUri,
        }),
      }));
      const u = await json<{ id: string; username: string; global_name: string | null; avatar: string | null }>(
        await fetch(`${API}/users/@me`, { headers: { Authorization: `Bearer ${token.access_token}` } }));
      return { id: u.id, name: u.global_name ?? u.username, avatar: avatarUrl(u) };
    },
    async member(userId) {
      const res = await bot(`/guilds/${cfg.guildId}/members/${userId}`);
      if (res.status === 404) return null;
      const m = await json<{ roles: string[]; nick: string | null; user: { username: string; global_name: string | null } }>(res);
      return { roles: m.roles, displayName: m.nick ?? m.user.global_name ?? m.user.username };
    },
    async user(userId) {
      const res = await bot(`/users/${userId}`);
      if (res.status === 404 || res.status === 400) return null;
      const u = await json<{ id: string; username: string; global_name: string | null }>(res);
      return { id: u.id, name: u.global_name ?? u.username };
    },
    async roles() {
      const rs = await json<{ id: string; name: string; position: number; managed: boolean }[]>(await bot(`/guilds/${cfg.guildId}/roles`));
      return rs.map(({ id, name, position, managed }) => ({ id, name, position, managed }));
    },
    async channels() {
      const cs = await json<{ id: string; name: string; type: number; parent_id: string | null }[]>(await bot(`/guilds/${cfg.guildId}/channels`));
      return cs.map((c) => ({ id: c.id, name: c.name, type: c.type, parentId: c.parent_id }));
    },
  };
}
