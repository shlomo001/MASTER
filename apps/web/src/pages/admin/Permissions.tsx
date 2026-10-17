import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, put } from "../../lib/api";
import type { Perm } from "../../lib/types";
import { Card, PageHead, useAction } from "../../ui";

interface PermKeyInfo { key: Perm; label: string; ownerOnlyByDefault: boolean; inheritsFrom: Perm | null }
interface PermsData { keys: PermKeyInfo[]; matrix: Partial<Record<Perm, string[]>>; managerRoleId: string | null }
interface Role { id: string; name: string; position: number; managed: boolean }

/**
 * מטריצת ההרשאות (רק לבעלים): כל שורה פעולה, כל עמודה רול בדיסקורד.
 * הבעלים מורשים תמיד להכול. כלל "אין פעולה על דרגה שווה או גבוהה" חל בנוסף.
 */
export function PermissionsPage() {
  const data = useQuery({ queryKey: ["permissions"], queryFn: () => api<PermsData>("/admin/permissions") });
  const roles = useQuery({ queryKey: ["discord-roles"], queryFn: () => api<Role[]>("/admin/discord/roles") });
  const act = useAction();
  const [matrix, setMatrix] = useState<Record<string, string[]>>({});
  const [columns, setColumns] = useState<string[]>([]);
  const [add, setAdd] = useState("");

  // מה בתוקף היום לכל מפתח (כולל ברירות המחדל), כדי שהטבלה תראה בדיוק את המצב
  useEffect(() => {
    const d = data.data;
    if (!d) return;
    const eff: Record<string, string[]> = {};
    // מפתח שיורש (למשל ביטול חסימה): כמו המפתח שלו, שמופיע לפניו ברשימה
    for (const k of d.keys) {
      eff[k.key] = d.matrix[k.key] ?? (k.inheritsFrom ? [...(eff[k.inheritsFrom] ?? [])] : k.ownerOnlyByDefault || !d.managerRoleId ? [] : [d.managerRoleId]);
    }
    setMatrix(eff);
    setColumns([...new Set([...(d.managerRoleId ? [d.managerRoleId] : []), ...Object.values(eff).flat()])]);
  }, [data.data]);

  const roleName = useMemo(() => {
    const m = new Map((roles.data ?? []).map((r) => [r.id, r.name]));
    if (data.data?.managerRoleId && !m.has(data.data.managerRoleId)) m.set(data.data.managerRoleId, "רול הניהול");
    return m;
  }, [roles.data, data.data]);
  const addable = (roles.data ?? []).filter((r) => !r.managed && !columns.includes(r.id) && r.name !== "@everyone")
    .sort((a, b) => b.position - a.position);
  const toggle = (key: string, role: string) =>
    setMatrix((m) => ({ ...m, [key]: m[key]?.includes(role) ? m[key]!.filter((r) => r !== role) : [...(m[key] ?? []), role] }));
  // הסרת רול מהטבלה: הוא מאבד את כל הפעולות (חל רק אחרי שמירה)
  const removeColumn = (role: string) => {
    setColumns((cs) => cs.filter((c) => c !== role));
    setMatrix((m) => Object.fromEntries(Object.entries(m).map(([k, rs]) => [k, rs.filter((r) => r !== role)])));
  };

  if (!data.data) return <PageHead title="הרשאות" />;
  return (
    <>
      <PageHead title="הרשאות" sub="מי מורשה לכל פעולה, באתר ובבוט. רק הבעלים רואים ועורכים את העמוד הזה." />
      <Card tone="gold" title="🔐 מטריצת הרשאות"
        desc="מסמנים לכל פעולה אילו רולים מורשים. הבעלים מורשים תמיד להכול, ובנוסף חל הכלל שאין פעולה על חבר צוות בדרגה שווה או גבוהה.">
        {columns.length > 4 && <p className="hint mt">יש עוד רולים משמאל: גוללים את הטבלה הצידה.</p>}
        <div className="perm-wrap">
          <table className="perm-table">
            <thead>
              <tr>
                <th scope="col">פעולה</th>
                {columns.map((r) => (
                  <th scope="col" key={r}>
                    <span className="perm-role">{roleName.get(r) ?? r}</span>
                    <button type="button" className="perm-remove" title="הסרת הרול מהטבלה" aria-label={`הסרת ${roleName.get(r) ?? r} מהטבלה`}
                      onClick={() => removeColumn(r)}>✕</button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.data.keys.map((k) => (
                <tr key={k.key}>
                  <th scope="row">{k.label}</th>
                  {columns.map((r) => (
                    <td key={r}>
                      <input type="checkbox" aria-label={`${k.label} · ${roleName.get(r) ?? r}`}
                        checked={matrix[k.key]?.includes(r) ?? false} onChange={() => toggle(k.key, r)} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="inline mt">
          <label className="lbl">הוספת רול לטבלה
            <select value={add} onChange={(e) => setAdd(e.target.value)}>
              <option value="">בחר רול</option>
              {addable.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <div className="btns" style={{ alignSelf: "end" }}>
            <button className="btn" disabled={!add} onClick={() => { setColumns([...columns, add]); setAdd(""); }}>הוספה</button>
          </div>
        </div>
        <p className="hint mt">שינויים, הוספה והסרה של רולים חלים רק אחרי "שמירת ההרשאות".</p>
        <div className="btns mt">
          <button className="btn primary" onClick={() => void act(() => put("/admin/permissions", { matrix }), "ההרשאות נשמרו. הן חלות מיד, באתר ובבוט.")}>שמירת ההרשאות</button>
        </div>
      </Card>
    </>
  );
}
