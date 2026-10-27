import { useId, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Notice, NoticeField, NoticeItem, StaffRow, Tone } from "../../lib/types";
import { Card, cleanNoticeText, NoticeCard, Tag, useCan, useStaff } from "../../ui";

/**
 * הדוח השבועי באתר: קוביות סיכום, טבלה אחת לפי אדם (כל אחד פעם אחת, עם כל המצבים שלו)
 * וטבלת זכאים לקידום. דוח ישן בלי נתונים מובנים (items) מוצג כמו קודם.
 */
export function ReportCard({ n }: { n: Notice }) {
  const staff = useStaff();
  const names = Object.fromEntries((staff.data ?? []).map((m) => [m.discordId, m.niceName]));
  if (!n.fields?.some((f) => f.items)) return <NoticeCard n={n} names={names} />;
  return <WeeklyReport n={n} staff={staff.data ?? []} />;
}

/** מצבים שמופיעים בטבלה, לפי הסדר של הקוביות */
const STATUS = {
  inactive: { icon: "🔴", label: "לא פעילים" },
  below: { icon: "📉", label: "מתחת למינימום" },
  joined: { icon: "🆕", label: "הצטרפו השבוע" },
  leave: { icon: "🗓️", label: "בהיעדרות" },
  holds: { icon: "⏸️", label: "קידום מעוכב" },
  expired: { icon: "⌛", label: "אזהרות שפגו" },
} as const;
type StatusKey = keyof typeof STATUS;
const STATUS_KEYS = Object.keys(STATUS) as StatusKey[];

interface Person { id: string; pct?: number; items: Partial<Record<StatusKey, NoticeItem>> }

const pctTone = (pct: number): Tone => (pct >= 100 ? "success" : pct >= 50 ? "warning" : "danger");
/** "8.11" בתגיות, כדי שיהיו קצרות */
const short = (d: string) => new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric" }).format(new Date(d));

function WeeklyReport({ n, staff }: { n: Notice; staff: StaffRow[] }) {
  const can = useCan();
  const promoId = useId();
  const [filter, setFilter] = useState<StatusKey | null>(null);
  const byId = new Map(staff.map((m) => [m.discordId, m]));
  const names = Object.fromEntries(staff.map((m) => [m.discordId, m.niceName]));
  const field = (key: string): NoticeField | undefined => n.fields?.find((f) => f.key === key);

  // כל אדם פעם אחת, עם כל המצבים שלו
  const people = new Map<string, Person>();
  for (const key of STATUS_KEYS) {
    for (const it of field(key)?.items ?? []) {
      const p = people.get(it.id) ?? { id: it.id, items: {} };
      p.items[key] = it;
      if (it.pct !== undefined) p.pct = it.pct;
      people.set(it.id, p);
    }
  }
  const name = (id: string) => byId.get(id)?.niceName ?? "חבר צוות";
  const level = (id: string) => byId.get(id)?.level ?? -1;
  // מהאחוז הנמוך (בלי אחוז: בסוף), אחר כך מהדרגה הגבוהה
  const rows = [...people.values()]
    .filter((p) => !filter || p.items[filter])
    .sort((a, b) => (a.pct ?? Infinity) - (b.pct ?? Infinity) || level(b.id) - level(a.id) || name(a.id).localeCompare(name(b.id), "he"));

  const below = field("below");
  const promo = field("promo");
  const blacklist = field("blacklist");
  const scrollToPromo = () => document.getElementById(promoId)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <Card tone={n.tone} title={n.title} desc={n.description ? cleanNoticeText(n.description, names) : undefined}>
      <div className="rep-tiles">
        {STATUS_KEYS.map((key) => {
          const f = field(key);
          if (!f) return null;
          const missing = !f.items; // אין טבלאות פעילות תקינות
          return (
            <button key={key} type="button" className="rep-tile" aria-pressed={filter === key} disabled={missing || !f.count}
              onClick={() => setFilter(filter === key ? null : key)}>
              <span className="rep-tile-num num">{missing ? "-" : f.count ?? 0}</span>
              <span className="rep-tile-label">{STATUS[key].icon} {STATUS[key].label}</span>
            </button>
          );
        })}
        {promo && (
          <button type="button" className="rep-tile" disabled={!promo.count} onClick={scrollToPromo}>
            <span className="rep-tile-num num">{promo.count ?? 0}</span>
            <span className="rep-tile-label">⬆️ זכאים לקידום</span>
          </button>
        )}
        {blacklist && <Tile to={can("view") ? "/admin/blacklist" : undefined} num={blacklist.count ?? 0} label="⛔ רשימה שחורה" />}
      </div>

      {below && !below.items && <p className="hint mt">⚠️ {cleanNoticeText(below.value, names)}</p>}

      <h3 className="rep-head">
        {filter ? `${STATUS[filter].icon} ${STATUS[filter].label} (${rows.length})` : `דורשים תשומת לב (${rows.length})`}
        {filter && <button type="button" className="btn small" onClick={() => setFilter(null)}>הצגת כולם</button>}
      </h3>
      {rows.length ? (
        <table className="rep-table">
          <thead><tr><th>שם</th><th>דרגה</th><th>השבוע</th><th>מצב</th></tr></thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id}>
                <td className="rep-name"><PersonLink id={p.id} known={byId.has(p.id)} name={name(p.id)} /></td>
                <td className="rep-rank">{byId.get(p.id)?.rankName ?? ""}</td>
                <td className="rep-week">
                  {p.pct === undefined ? <span className="hint">-</span> : (
                    <span className="rep-bar" aria-label={`${p.pct}% מהמינימום`}>
                      <span className="bar-track"><span className={`bar-fill ${pctTone(p.pct)}`} style={{ width: `${Math.min(100, Math.max(0, p.pct))}%` }} /></span>
                      <span className="rep-pct num">{p.pct}%</span>
                    </span>
                  )}
                </td>
                <td className="rep-tags"><div className="flags">{statusTags(p)}</div></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="empty">{filter ? `אין אף אחד ב${STATUS[filter].label}.` : "כל הצוות עבר את המינימום השבוע, ואין מה לבדוק. 🎉"}</p>}

      {promo?.items && (
        <>
          <h3 className="rep-head" id={promoId}>⬆️ זכאים לקידום ({promo.items.length})</h3>
          {promo.items.length ? (
            <table className="rep-table rep-promo">
              <thead><tr><th>שם</th><th>דרגה</th><th>בדרגה</th><th>הערה</th></tr></thead>
              <tbody>
                {[...promo.items].sort((a, b) => (b.days ?? 0) - (a.days ?? 0)).map((it) => (
                  <tr key={it.id}>
                    <td className="rep-name"><PersonLink id={it.id} known={byId.has(it.id)} name={name(it.id)} /></td>
                    <td className="rep-rank">{byId.get(it.id)?.rankName ?? ""}</td>
                    <td className="rep-days num">{it.days ?? "-"} ימים</td>
                    <td className="rep-tags">{it.note ? <Tag tone="warning">⚠️ {it.note}</Tag> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="empty">אין זכאים לקידום השבוע.</p>}
        </>
      )}
    </Card>
  );
}

function Tile({ to, num, label }: { to?: string; num: number; label: string }) {
  const body = <><span className="rep-tile-num num">{num}</span><span className="rep-tile-label">{label}</span></>;
  return to ? <Link className="rep-tile" to={to}>{body}</Link> : <div className="rep-tile">{body}</div>;
}

/** השם עטוף ב-bdi: שם באנגלית ליד שם בעברית לא מתהפך */
function PersonLink({ id, known, name }: { id: string; known: boolean; name: string }) {
  return known ? <Link to={`/admin/staff/${id}`}><bdi>{name}</bdi></Link> : <bdi>{name}</bdi>;
}

function statusTags(p: Person): ReactNode[] {
  const tags: ReactNode[] = [];
  const { inactive, below, joined, leave, holds, expired } = p.items;
  if (inactive) tags.push(<Tag key="inactive" tone="danger">לא פעיל</Tag>);
  // מתחת למינימום ועדיין לא סומן לא פעיל (מי שלא פעיל כבר מסומן באדום, והאחוז בפס)
  else if (below) tags.push(<Tag key="below" tone="warning">מתחת למינימום</Tag>);
  if (joined) tags.push(<Tag key="joined" tone="info">חדש השבוע</Tag>);
  if (leave) tags.push(<Tag key="leave">{leave.until ? `בהיעדרות עד ${short(leave.until)}` : "בהיעדרות"}</Tag>);
  if (holds) tags.push(<Tag key="holds" tone="warning">{holds.until ? `קידום מעוכב עד ${short(holds.until)}` : "קידום מעוכב"}</Tag>);
  if (expired) tags.push(<Tag key="expired" tone="success">אזהרה פגה</Tag>);
  return tags;
}
