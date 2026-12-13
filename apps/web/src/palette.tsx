import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { api } from "./lib/api";
import type { CommandsData } from "./lib/commands";
import { KIND_LABEL, searchAll, type Hit, type PaletteSources } from "./lib/palette";
import type { StaffRow } from "./lib/types";

/**
 * חיפוש גלובלי: Ctrl+K (או Cmd+K) מכל עמוד, או הכפתור בתפריט.
 * pages: רק העמודים שמותר למחובר לראות. אנשי צוות: רק למי שרואה את הצוות (seesStaff). השרת אוכף בכל מקרה.
 */
export function CommandPalette({ pages, seesStaff }: { pages: PaletteSources["pages"]; seesStaff: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [pick, setPick] = useState(0);
  const ref = useRef<HTMLDialogElement>(null);
  const nav = useNavigate();
  // נטען רק אחרי הפתיחה הראשונה, ומשתמש באותו מטמון כמו שאר האתר
  const staff = useQuery({ queryKey: ["staff", {}], queryFn: () => api<StaffRow[]>("/admin/staff"), enabled: open && seesStaff });
  const cmds = useQuery({ queryKey: ["commands"], queryFn: () => api<CommandsData>("/me/commands"), enabled: open });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === "k" || e.key === "K" || e.code === "KeyK")) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const d = ref.current;
    if (open && d && !d.open) { setQ(""); setPick(0); d.showModal(); }
    if (!open && d?.open) d.close();
  }, [open]);

  const hits = useMemo(() => searchAll({ pages, staff: seesStaff ? staff.data ?? [] : [], commands: cmds.data?.commands ?? [] }, q),
    [pages, seesStaff, staff.data, cmds.data, q]);

  const go = (h: Hit) => { setOpen(false); void nav(h.to); };

  return (
    <>
      <button type="button" className="btn small palette-btn" onClick={() => setOpen(true)} aria-keyshortcuts="Control+K">
        🔎 חיפוש <kbd dir="ltr">Ctrl K</kbd>
      </button>
      <dialog ref={ref} className="palette" aria-label="חיפוש בכל האתר" onClose={() => setOpen(false)}
        onClick={(e) => { if (e.target === ref.current) setOpen(false); }}>
        <input type="search" autoFocus value={q} placeholder="חיפוש עמוד, איש צוות (שם או ID) או פקודה" aria-label="חיפוש בכל האתר"
          aria-controls="palette-results" aria-activedescendant={hits[pick] ? `pal-${pick}` : undefined}
          onChange={(e) => { setQ(e.target.value); setPick(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setPick(Math.min(pick + 1, hits.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setPick(Math.max(pick - 1, 0)); }
            else if (e.key === "Enter" && hits[pick]) { e.preventDefault(); go(hits[pick]!); }
          }} />
        <ul className="search-results palette-results" id="palette-results" role="listbox">
          {hits.length ? hits.map((h, k) => (
            <li key={h.key} id={`pal-${k}`} role="option" aria-selected={k === pick} className={k === pick ? "active" : ""}
              onMouseDown={(e) => { e.preventDefault(); go(h); }} onMouseEnter={() => setPick(k)}>
              {(k === 0 || hits[k - 1]!.kind !== h.kind) && <span className="palette-kind">{KIND_LABEL[h.kind]}</span>}
              <strong dir="auto">{h.title}</strong>{h.sub && <span className="meta"> · {h.sub}</span>}
            </li>
          )) : <li className="empty">{staff.isFetching || cmds.isFetching ? "טוען..." : "לא נמצא כלום."}</li>}
        </ul>
        <p className="hint">חיצים לבחירה · Enter לפתיחה · Esc לסגירה</p>
      </dialog>
    </>
  );
}
