/**
 * חיפוש גלובלי (Ctrl+K): עמודים, אנשי צוות ופקודות. כאן רק הסינון והדירוג, בלי React.
 * המקורות כבר מסוננים לפי ההרשאות לפני שהם מגיעים לכאן.
 */
import { extractDiscordId } from "./discordId";

export type HitKind = "page" | "staff" | "command";
export interface Hit { kind: HitKind; key: string; title: string; sub?: string; to: string }

export interface PaletteSources {
  pages: { to: string; label: string; icon: string }[];
  staff: { discordId: string; niceName: string; rankName: string }[];
  commands: { id: string; cmd: string; description: string; group: string }[];
}

const PER_KIND = 6;

const norm = (s: string) => s.toLowerCase().trim();

/** 0: מתחיל במילה, 1: מופיע באמצע, -1: לא מופיע */
function score(text: string, q: string): number {
  const t = norm(text);
  const at = t.indexOf(q);
  if (at < 0) return -1;
  return at === 0 || /\s|\//.test(t[at - 1] ?? "") ? 0 : 1;
}

function best<T>(items: T[], q: string, fields: (x: T) => string[]): T[] {
  return items
    .map((x) => ({ x, s: Math.min(...fields(x).map((f) => score(f, q)).map((n) => (n < 0 ? 9 : n))) }))
    .filter((r) => r.s < 9)
    .sort((a, b) => a.s - b.s)
    .slice(0, PER_KIND)
    .map((r) => r.x);
}

export function searchAll(src: PaletteSources, query: string): Hit[] {
  const q = norm(query);
  const pages = (q ? best(src.pages, q, (p) => [p.label]) : src.pages.slice(0, 8))
    .map((p): Hit => ({ kind: "page", key: `p:${p.to}`, title: `${p.icon} ${p.label}`, to: p.to }));
  if (!q) return pages;
  const id = extractDiscordId(q);
  const staff = (id ? src.staff.filter((m) => m.discordId === id) : best(src.staff, q, (m) => [m.niceName, m.discordId]))
    .map((m): Hit => ({ kind: "staff", key: `s:${m.discordId}`, title: m.niceName, sub: m.rankName, to: `/admin/staff/${m.discordId}` }));
  const commands = id ? [] : best(src.commands, q, (c) => [c.cmd.replace(/^\//, ""), c.description, c.group])
    .map((c): Hit => ({ kind: "command", key: `c:${c.id}`, title: c.cmd, sub: c.description, to: `/commands?q=${encodeURIComponent(query.trim())}` }));
  return [...pages, ...staff, ...commands];
}

export const KIND_LABEL: Record<HitKind, string> = { page: "עמודים", staff: "אנשי צוות", command: "פקודות" };
