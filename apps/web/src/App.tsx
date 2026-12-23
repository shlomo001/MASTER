import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { api, ApiError, post } from "./lib/api";
import type { Me, Perm } from "./lib/types";
import { MePage } from "./pages/Me";
import { MgmtPage } from "./pages/Mgmt";
import { MgmtLogPage } from "./pages/MgmtLog";
import { CommandsPage } from "./pages/Commands";
import { TrainingsPage } from "./pages/Trainings";
import { TalksPage } from "./pages/Talks";
import { DutyPage } from "./pages/Duty";
import { StaffWorkspace } from "./pages/admin/StaffList";
import { StaffProfilePage } from "./pages/admin/StaffProfile";
import { WarningsPage } from "./pages/admin/Warnings";
import { AbsencesPage } from "./pages/admin/Absences";
import { ActivityPage } from "./pages/admin/Activity";
import { SitsPage } from "./pages/admin/Sits";
import { ListsPage } from "./pages/admin/Lists";
import { PromoPage } from "./pages/admin/Promo";
import { BlacklistPage } from "./pages/admin/Blacklist";
import { RankHoldsPage } from "./pages/admin/RankHolds";
import { SettingsPage } from "./pages/admin/Settings";
import { SystemPage } from "./pages/admin/System";
import { PermissionsPage } from "./pages/admin/Permissions";
import { LogPage } from "./pages/admin/Log";
import { ReportsPage } from "./pages/admin/Reports";
import { TalkNeedsPage } from "./pages/admin/TalkNeeds";
import { AssistantPage } from "./pages/admin/Assistant";
import { LookupPage } from "./pages/admin/Lookup";
import { DiscordTimePage } from "./pages/admin/DiscordTime";
import { CandidatesPage } from "./pages/admin/Candidates";
import { MessagesPage } from "./pages/admin/Messages";
import { PageErrorBoundary } from "./errorBoundary";
import { MeContext, StaffSearch } from "./ui";
import { CommandPalette } from "./palette";
import { NavIcon } from "./icons";
import { NavPagesContext, useFavorites } from "./lib/favorites";

export function App() {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/me") });
  if (me.isLoading) return <div className="login"><img src="/brand.gif" alt="" width={120} height={120} style={{ borderRadius: 18 }} /></div>;
  if (me.error instanceof ApiError && me.error.status === 401) return <Login />;
  if (me.error) return <Login error="לא ניתן להתחבר לשרת כרגע. נסה שוב בעוד דקה." />;
  if (!me.data || me.data.role === "none") return <NoAccess me={me.data!} />;
  return <Shell me={me.data} />;
}

function Login({ error }: { error?: string }) {
  const login = new URLSearchParams(location.search).get("login");
  const failed = login === "failed";
  const denied = login === "denied";
  const back = encodeURIComponent(location.pathname === "/" ? "/" : location.pathname);
  return (
    <main className="login">
      <div className="login-box">
        <img src="/brand.gif" alt="הלוגו של New Gamers" />
        <h1 className="login-title">ניהול צוות</h1>
        <p>כניסה לחברי הצוות וההנהלה של New Gamers. ההתחברות היא עם החשבון שלך בדיסקורד.</p>
        {(error || failed || denied) && <p className="error-text">{error ?? (denied ? "האתר זמין רק למי שנמצא בשרת הדיסקורד של New Gamers." : "ההתחברות לא הושלמה. נסה שוב.")}</p>}
        <a className="btn discord" href={`/api/auth/login?back=${back}&site=${encodeURIComponent(location.origin)}`}>כניסה עם דיסקורד</a>
      </div>
    </main>
  );
}

function NoAccess({ me }: { me: Me }) {
  return (
    <main className="login">
      <div className="login-box">
        <img src="/brand.gif" alt="" />
        <h1 className="login-title">אין גישה</h1>
        <p>{me?.user.name ? `${me.user.name}, ` : ""}האתר פתוח רק לחברי צוות פעילים ולהנהלה. אם קיבלת עכשיו את הרול, רענן את הדף.</p>
        <LogoutButton />
      </div>
    </main>
  );
}

function LogoutButton() {
  const qc = useQueryClient();
  const out = async (path: string) => { await post(path); qc.clear(); location.href = "/"; };
  return (
    <div className="logout">
      <button className="btn small" onClick={() => void out("/auth/logout")}>יציאה</button>
      <button className="linklike hint" onClick={() => void out("/auth/logout-all")}>ניתוק מכל המכשירים</button>
    </div>
  );
}

/** כל פריט בתפריט: ההרשאה שהוא דורש (השרת אוכף בכל מקרה). "owner" = רק הבעלים */
const NAV: { to: string; label: string; icon: string; group?: string; need: Perm | Perm[] | "owner" }[] = [
  // "סקירה" עברה ללשונית "סקירת הנהלה" בעמוד שלי
  { to: "/admin/staff", label: "הצוות שלי", icon: "👥", group: "הנהלה", need: "view" },
  { to: "/admin/absences", label: "היעדרויות", icon: "🗓️", need: "view" },
  { to: "/admin/warnings", label: "אזהרות", icon: "⚠️", need: "view" },
  { to: "/admin/activity", label: "פעילות", icon: "📈", need: "view" },
  // גם למי שיש לו רק "צריכים שיחה" בלי אזור ההנהלה (למשל אחראי צוות): ראו למטה
  { to: "/admin/talks", label: "צריכים שיחה", icon: "🗣️", need: ["view", "talks"] },
  { to: "/admin/sits", label: "צפיות בסיטים", icon: "👀", need: "view" },
  { to: "/admin/promo", label: "קידומים", icon: "⬆️", need: "view" },
  // מועמדים (עוד לא בצוות): הודעה פרטית מהבוט, באותה הרשאה של הודעה לחבר צוות
  { to: "/admin/candidates", label: "הודעות למועמדים", icon: "📬", need: "message" },
  // הודעה מהבוט לצוות ולהנהלה (לפי דרגות, ID, הנהלה או כולם), עכשיו או בזמן שנקבע
  { to: "/admin/messages", label: "הודעות מהבוט", icon: "📨", need: "message" },
  { to: "/admin/lists", label: "בונה רשימות", icon: "📝", need: "view" },
  { to: "/admin/rankholds", label: "עיכובי דרגה", icon: "⏸️", need: "view" },
  // הבדיקה לפי Discord ID פתוחה לכל מי שרואה את האתר. הרשימה המלאה והחסימה: לפי ההרשאות בעמוד
  { to: "/admin/blacklist", label: "רשימה שחורה", icon: "⛔", need: "view" },
  { to: "/admin/reports", label: "דוחות וגרפים", icon: "📚", need: "reports" },
  { to: "/admin/log", label: "יומן פעולות", icon: "📜", need: "log" },
  { to: "/admin/lookup", label: "בדיקת ID", icon: "🔎", group: "כלים", need: "view" },
  { to: "/admin/discord-time", label: "זמן לדיסקורד", icon: "🕒", need: "view" },
  // גם למי שיש לו את ההרשאה בלי אזור ההנהלה: ראו למטה
  { to: "/admin/assistant", label: "עוזר AI", icon: "🤖", need: "ai" },
  { to: "/admin/settings", label: "הגדרות", icon: "⚙️", group: "מערכת", need: "settings" },
  { to: "/admin/system", label: "מצב המערכת", icon: "🩺", need: "system" },
  { to: "/admin/permissions", label: "הרשאות", icon: "🔐", need: "owner" },
];

function Shell({ me }: { me: Me }) {
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const staffPage = loc.pathname === "/admin/staff" || loc.pathname.startsWith("/admin/staff/");
  const mgmtPage = loc.pathname === "/mgmt" || loc.pathname.startsWith("/mgmt/");
  const manager = me.role === "manager";
  const seesTrainings = me.owner || manager || !!me.mgmtMember || !!me.mgmtAdmin;
  const home = "/me";
  const can = (need: Perm | Perm[] | "owner") => me.owner || (need !== "owner" && (Array.isArray(need) ? need : [need]).some((k) => me.perms.includes(k)));
  const pending = usePendingRequests(manager && can("absences"));
  const allowed = (path: string) => NAV.some((n) => n.to === path && can(n.need));
  // החיפוש הגלובלי מציע רק את מה שמופיע בתפריט של המחובר
  const pages = [
    { to: "/me", label: "העמוד שלי", icon: "🙋" },
    { to: "/commands", label: "פקודות", icon: "📖" },
    ...(seesTrainings ? [{ to: "/trainings", label: "הדרכות", icon: "🎓" }] : []),
    ...(me.mgmtAdmin ? [{ to: "/mgmt", label: "הנהלה", icon: "👑" }] : []),
    ...(me.owner || me.mgmtMember || me.mgmtAdmin ? [{ to: "/records", label: "התפקדויות", icon: "📋" }] : []),
    ...(me.owner || me.mgmtMember || me.mgmtAdmin ? [{ to: "/talks", label: "שיחות אישיות", icon: "💬" }] : []),
    ...(me.owner || me.mgmtMember || me.mgmtAdmin ? [{ to: "/duty", label: "תורנות הנהלה", icon: "🗓️" }] : []),
    ...(!manager && can("talks") ? [{ to: "/admin/talks", label: "צריכים שיחה", icon: "🗣️" }] : []),
    ...(!manager && can("ai") ? [{ to: "/admin/assistant", label: "עוזר AI", icon: "🤖" }] : []),
    ...(manager ? NAV.filter((n) => can(n.need)).map(({ to, label, icon }) => ({ to, label, icon })) : []),
  ];
  const favs = useFavorites();
  const favPages = favs.map((to) => pages.find((p) => p.to === to)).filter((p): p is (typeof pages)[number] => !!p);
  const isFav = (to: string) => favPages.some((p) => p.to === to);
  return (
    <MeContext.Provider value={me}>
    <NavPagesContext.Provider value={pages}>
      <div className="shell">
        <aside className={`rail ${open ? "open" : ""}`}>
          <div className="brand">
            <img src="/brand.gif" alt="" />
            <div>
              <div className="brand-name" dir="ltr">New Gamers</div>
              <div className="brand-sub">פאנל צוות</div>
            </div>
          </div>
          <button className="btn small menu-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "סגירה" : "תפריט"}{!open && pending > 0 && <span className="badge" aria-label={`${pending} בקשות ממתינות`}>{pending}</span>}
          </button>
          <CommandPalette pages={pages} seesStaff={manager && allowed("/admin/staff")} />
          <nav className="nav" onClick={() => setOpen(false)}>
            {favPages.length > 0 && <div className="nav-group">מועדפים</div>}
            {favPages.map((p) => <NavItem key={p.to} to={p.to} label={p.label} end={p.to === "/admin"} fav badge={p.to === "/admin/absences" ? pending : 0} />)}
            {!isFav("/me") && <NavItem to="/me" label="העמוד שלי" />}
            {!isFav("/commands") && <NavItem to="/commands" label="פקודות" />}
            {/* ההדרכות: רק מנהלים והנהלה (השרת אוכף) */}
            {seesTrainings && !isFav("/trainings") && <NavItem to="/trainings" label="הדרכות" />}
            {/* הנהלה (מעל הצוות): רק מנהל קהילה ומעלה, בלי קשר למטריצת ההרשאות */}
            {me.mgmtAdmin && !isFav("/mgmt") && <NavItem to="/mgmt" label="הנהלה" />}
            {(me.owner || me.mgmtMember || me.mgmtAdmin) && !isFav("/records") && <NavItem to="/records" label="התפקדויות" />}
            {/* שיחות אישיות: כל ההנהלה (השרת אוכף מי רואה מה) */}
            {(me.owner || me.mgmtMember || me.mgmtAdmin) && !isFav("/talks") && <NavItem to="/talks" label="שיחות אישיות" />}
            {/* תורנות הנהלה: כל ההנהלה רואה, רק הבעלים עורכים (השרת אוכף) */}
            {(me.owner || me.mgmtMember || me.mgmtAdmin) && !isFav("/duty") && <NavItem to="/duty" label="תורנות הנהלה" />}
            {!manager && can("talks") && !isFav("/admin/talks") && <NavItem to="/admin/talks" label="צריכים שיחה" />}
            {!manager && can("ai") && !isFav("/admin/assistant") && <NavItem to="/admin/assistant" label="עוזר AI" />}
            {manager && NAV.filter((n) => can(n.need)).map((n) => (
              <Group key={n.to} group={n.group}>
                {!isFav(n.to) && <NavItem to={n.to} label={n.label} end={n.to === "/admin"} badge={n.to === "/admin/absences" ? pending : 0} />}
              </Group>
            ))}
          </nav>
          <div className="me-chip">
            {me.user.avatar ? <img src={me.user.avatar} alt="" /> : <span className="avatar" />}
            <div className="who"><span className="who-name" dir="auto" title={me.user.name}>{me.user.name}</span><small>{me.owner ? "בעלים" : manager ? "הנהלה" : "חבר צוות"}</small></div>
            <LogoutButton />
          </div>
        </aside>
        {/* כל עמוד הצוות (רשימה + פרופיל) חולק מפתח אחד, כדי שהרשימה לא תיבנה מחדש ותקפוץ לראש בכל מעבר בין אנשים */}
        <main className={`main${staffPage || mgmtPage ? " wide" : ""}`} key={staffPage ? "/admin/staff" : mgmtPage ? "/mgmt" : loc.pathname}>
          {manager && can("view") && <StaffSearch />}
          <PageErrorBoundary>
          <Routes>
            <Route path="/" element={<Navigate to={home} replace />} />
            <Route path="/me" element={<MePage />} />
            <Route path="/commands" element={<CommandsPage />} />
            {seesTrainings && <Route path="/trainings" element={<TrainingsPage />} />}
            {me.mgmtAdmin && <Route path="/mgmt/*" element={<MgmtPage />} />}
            {(me.owner || me.mgmtMember || me.mgmtAdmin) && <Route path="/records" element={<MgmtLogPage />} />}
            {(me.owner || me.mgmtMember || me.mgmtAdmin) && <Route path="/talks" element={<TalksPage />} />}
            {(me.owner || me.mgmtMember || me.mgmtAdmin) && <Route path="/duty" element={<DutyPage />} />}
            {(manager ? allowed("/admin/talks") : can("talks")) && <Route path="/admin/talks" element={<TalkNeedsPage />} />}
            {can("ai") && <Route path="/admin/assistant" element={<AssistantPage />} />}
            {manager && (
              <>
                {/* הסקירה הישנה: עכשיו לשונית בעמוד שלי */}
                <Route path="/admin" element={<Navigate to="/me?tab=mgmt" replace />} />
                {allowed("/admin/staff") && (
                  <Route path="/admin/staff" element={<StaffWorkspace />}>
                    <Route index element={null} />
                    <Route path=":id" element={<StaffProfilePage />} />
                  </Route>
                )}
                {allowed("/admin/absences") && <Route path="/admin/absences" element={<AbsencesPage />} />}
                {allowed("/admin/warnings") && <Route path="/admin/warnings" element={<WarningsPage />} />}
                {allowed("/admin/activity") && <Route path="/admin/activity" element={<ActivityPage />} />}
                {allowed("/admin/lookup") && <Route path="/admin/lookup" element={<LookupPage />} />}
                {allowed("/admin/discord-time") && <Route path="/admin/discord-time" element={<DiscordTimePage />} />}
                {allowed("/admin/sits") && <Route path="/admin/sits" element={<SitsPage />} />}
                {allowed("/admin/promo") && <Route path="/admin/promo" element={<PromoPage />} />}
                {allowed("/admin/candidates") && <Route path="/admin/candidates" element={<CandidatesPage />} />}
                {allowed("/admin/messages") && <Route path="/admin/messages" element={<MessagesPage />} />}
                {allowed("/admin/lists") && <Route path="/admin/lists" element={<ListsPage />} />}
                {allowed("/admin/rankholds") && <Route path="/admin/rankholds" element={<RankHoldsPage />} />}
                {allowed("/admin/blacklist") && <Route path="/admin/blacklist" element={<BlacklistPage />} />}
                {allowed("/admin/reports") && <Route path="/admin/reports" element={<ReportsPage />} />}
                {allowed("/admin/log") && <Route path="/admin/log" element={<LogPage />} />}
                {allowed("/admin/settings") && <Route path="/admin/settings" element={<SettingsPage />} />}
                {allowed("/admin/system") && <Route path="/admin/system" element={<SystemPage />} />}
                {allowed("/admin/permissions") && <Route path="/admin/permissions" element={<PermissionsPage />} />}
              </>
            )}
            <Route path="*" element={<Navigate to={home} replace />} />
          </Routes>
          </PageErrorBoundary>
        </main>
      </div>
    </NavPagesContext.Provider>
    </MeContext.Provider>
  );
}

/** פריט בתפריט: אייקון בקופסה, שם, מספר אדום וכוכב למועדפים */
function NavItem({ to, label, end, badge = 0, fav }: { to: string; label: string; end?: boolean; badge?: number; fav?: boolean }) {
  return (
    <NavLink to={to} end={end}>
      <span className="nav-icon"><NavIcon to={to} /></span>
      <span className="nav-label">{label}</span>
      {badge > 0 && <span className="badge" aria-label={`${badge} בקשות ממתינות`}>{badge}</span>}
      {fav && <span className="nav-fav" aria-hidden="true">★</span>}
    </NavLink>
  );
}

/** כמה בקשות היעדרות ממתינות (למספר האדום בתפריט). מתעדכן כל 30 שניות */
function usePendingRequests(enabled: boolean): number {
  const q = useQuery({
    queryKey: ["absences"], enabled, refetchInterval: 30_000,
    queryFn: () => api<{ pending: unknown[] }>("/admin/absences"),
  });
  return enabled ? q.data?.pending.length ?? 0 : 0;
}

const Group = ({ group, children }: { group?: string; children: ReactNode }) => (
  <>{group && <div className="nav-group">{group}</div>}{children}</>
);
