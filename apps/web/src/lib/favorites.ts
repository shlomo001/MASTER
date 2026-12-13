import { createContext, useContext, useSyncExternalStore } from "react";

/** עמודים מועדפים: נשמרים רק בדפדפן הזה (כמו בפאנל של New Gamers), בלי שרת */
const KEY = "ng-favorites";
const listeners = new Set<() => void>();
let cache: string[] | null = null;

function read(): string[] {
  if (cache) return cache;
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    cache = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch { cache = []; }
  return cache;
}

export function toggleFavorite(path: string) {
  const cur = read();
  cache = cur.includes(path) ? cur.filter((p) => p !== path) : [...cur, path];
  try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* בלי אחסון: רק עד רענון */ }
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useFavorites = () => useSyncExternalStore(subscribe, read, read);

/** העמודים שהמחובר רואה בתפריט: רק אותם אפשר לסמן כמועדפים */
export interface NavPage { to: string; label: string }
export const NavPagesContext = createContext<NavPage[]>([]);
export const useNavPages = () => useContext(NavPagesContext);

/** לאיזה עמוד בתפריט שייכת הכתובת (פרופיל של חבר צוות → עמוד הצוות) */
export function pageFor(pathname: string, pages: NavPage[]): NavPage | undefined {
  return pages
    .filter((p) => pathname === p.to || (p.to !== "/admin" && pathname.startsWith(p.to + "/")))
    .sort((a, b) => b.to.length - a.to.length)[0];
}
