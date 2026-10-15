import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { api, ApiError, post } from "./lib/api";
import type { Me } from "./lib/types";
import { MePage } from "./pages/Me";
import { Overview } from "./pages/admin/Overview";
import { StaffList } from "./pages/admin/StaffList";
import { StaffProfilePage } from "./pages/admin/StaffProfile";
import { WarningsPage } from "./pages/admin/Warnings";
import { AbsencesPage } from "./pages/admin/Absences";
import { ActivityPage } from "./pages/admin/Activity";
import { PromoPage } from "./pages/admin/Promo";
import { BlacklistPage } from "./pages/admin/Blacklist";
import { RankHoldsPage } from "./pages/admin/RankHolds";
import { SettingsPage } from "./pages/admin/Settings";
import { SystemPage } from "./pages/admin/System";

export function App() {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/me") });
  if (me.isLoading) return <div className="login"><img src="/brand.gif" alt="" width={120} height={120} style={{ borderRadius: 18 }} /></div>;
  if (me.error instanceof ApiError && me.error.status === 401) return <Login />;
  if (me.error) return <Login error="לא ניתן להתחבר לשרת כרגע. נסה שוב בעוד דקה." />;
  if (!me.data || me.data.role === "none") return <NoAccess me={me.data!} />;
  return <Shell me={me.data} />;
}

function Login({ error }: { error?: string }) {
  const failed = new URLSearchParams(location.search).get("login") === "failed";
  const back = encodeURIComponent(location.pathname === "/" ? "/" : location.pathname);
  return (
    <main className="login">
      <div className="login-box">
        <img src="/brand.gif" alt="הלוגו של New Gamers" />
        <h1 className="login-title">ניהול צוות</h1>
        <p>כניסה לחברי הצוות וההנהלה של New Gamers. ההתחברות היא עם החשבון שלך בדיסקורד.</p>
        {(error || failed) && <p className="error-text">{error ?? "ההתחברות לא הושלמה. נסה שוב."}</p>}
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
  return <button className="btn small" onClick={async () => { await post("/auth/logout"); qc.clear(); location.href = "/"; }}>יציאה</button>;
}

/** ownerOnly: רק לבעלים של המערכת (גם ה-API חוסם) */
const NAV: { to: string; label: string; icon: string; group?: string; ownerOnly?: boolean }[] = [
  { to: "/admin", label: "סקירה", icon: "📊", group: "הנהלה" },
  { to: "/admin/staff", label: "צוות", icon: "👥" },
  { to: "/admin/absences", label: "היעדרויות", icon: "🗓️" },
  { to: "/admin/warnings", label: "אזהרות", icon: "⚠️" },
  { to: "/admin/activity", label: "פעילות", icon: "📈" },
  { to: "/admin/promo", label: "קידומים", icon: "⬆️" },
  { to: "/admin/rankholds", label: "עיכובי דרגה", icon: "⏸️" },
  { to: "/admin/blacklist", label: "רשימה שחורה", icon: "⛔" },
  { to: "/admin/settings", label: "הגדרות", icon: "⚙️", group: "מערכת", ownerOnly: true },
  { to: "/admin/system", label: "מצב המערכת", icon: "🩺", ownerOnly: true },
];

function Shell({ me }: { me: Me }) {
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const manager = me.role === "manager";
  const home = manager ? "/admin" : "/me";
  return (
    <div className="shell">
      <aside className={`rail ${open ? "open" : ""}`}>
        <div className="brand">
          <img src="/brand.gif" alt="" />
          <div>
            <div className="brand-name">ניהול צוות</div>
            <div className="brand-sub">New Gamers</div>
          </div>
        </div>
        <button className="btn small menu-btn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "סגירה" : "תפריט"}</button>
        <nav className="nav" onClick={() => setOpen(false)}>
          <NavLink to="/me">🙋 העמוד שלי</NavLink>
          {manager && NAV.filter((n) => !n.ownerOnly || me.owner).map((n) => (
            <Group key={n.to} group={n.group}>
              <NavLink to={n.to} end={n.to === "/admin"}>{n.icon} {n.label}</NavLink>
            </Group>
          ))}
        </nav>
        <div className="me-chip">
          {me.user.avatar ? <img src={me.user.avatar} alt="" /> : <span className="avatar" />}
          <div className="who">{me.user.name}<small>{manager ? "הנהלה" : "חבר צוות"}</small></div>
          <LogoutButton />
        </div>
      </aside>
      <main className="main" key={loc.pathname}>
        <Routes>
          <Route path="/" element={<Navigate to={home} replace />} />
          <Route path="/me" element={<MePage />} />
          {manager && (
            <>
              <Route path="/admin" element={<Overview owner={me.owner} />} />
              <Route path="/admin/staff" element={<StaffList />} />
              <Route path="/admin/staff/:id" element={<StaffProfilePage />} />
              <Route path="/admin/absences" element={<AbsencesPage />} />
              <Route path="/admin/warnings" element={<WarningsPage />} />
              <Route path="/admin/activity" element={<ActivityPage />} />
              <Route path="/admin/promo" element={<PromoPage />} />
              <Route path="/admin/rankholds" element={<RankHoldsPage />} />
              <Route path="/admin/blacklist" element={<BlacklistPage />} />
              {me.owner && <Route path="/admin/settings" element={<SettingsPage />} />}
              {me.owner && <Route path="/admin/system" element={<SystemPage />} />}
            </>
          )}
          <Route path="*" element={<Navigate to={home} replace />} />
        </Routes>
      </main>
    </div>
  );
}

const Group = ({ group, children }: { group?: string; children: ReactNode }) => (
  <>{group && <div className="nav-group">{group}</div>}{children}</>
);
