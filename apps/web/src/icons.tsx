/** אייקוני קו לתפריט ולקיצורי הדרך (במקום אימוג'י), לפי כתובת העמוד */
const PATHS: Record<string, string> = {
  "/me": "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  "/commands": "M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5",
  "/trainings": "M22 10L12 5 2 10l10 5 10-5zM6 12v5c3 2 9 2 12 0v-5",
  "/mgmt": "M3 7l4 5 5-7 5 7 4-5-2 12H5z",
  "/records": "M9 2h6v4H9zM9 4H5v18h14V4h-4M9 12h6M9 16h6",
  "/duty": "M3 5h18v16H3zM16 3v4M8 3v4M3 10h18M8 14h2M14 14h2M8 18h2",
  "/admin": "M3 10l9-7 9 7v10a2 2 0 0 1-2 2h-4v-7H9v7H5a2 2 0 0 1-2-2z",
  "/admin/staff": "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
  "/admin/absences": "M3 5h18v16H3zM16 3v4M8 3v4M3 10h18",
  "/admin/warnings": "M12 3l10 18H2zM12 10v5M12 18h.01",
  "/admin/activity": "M22 12h-4l-3 9L9 3l-3 9H2",
  "/admin/talks": "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
  "/admin/sits": "M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  "/admin/promo": "M12 19V5M5 12l7-7 7 7",
  "/admin/candidates": "M4 4h16v16H4zM4 6l8 7 8-7",
  "/admin/messages": "M22 2L11 13M22 2l-7 20-4-9-9-4z",
  "/admin/lists": "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  "/admin/rankholds": "M6 4h4v16H6zM14 4h4v16h-4z",
  "/admin/blacklist": "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM4.9 4.9l14.2 14.2",
  "/admin/reports": "M3 3v18h18M7 15l4-4 3 3 5-6",
  "/admin/log": "M8 21h12a2 2 0 0 0 2-2v-2H10v2a2 2 0 1 1-4 0V5a2 2 0 0 0-2-2h14v14M14 8h-4M14 12h-4",
  "/admin/lookup": "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3",
  "/admin/discord-time": "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2",
  "/admin/assistant": "M4 8h16v12H4zM12 4v4M9 13h.01M15 13h.01M9 17h6",
  "/admin/settings": "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6",
  "/admin/system": "M3 12h4l3-8 4 16 3-8h4",
  "/admin/permissions": "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4",
};

export function NavIcon({ to }: { to: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[to] ?? PATHS["/admin"]} />
    </svg>
  );
}
