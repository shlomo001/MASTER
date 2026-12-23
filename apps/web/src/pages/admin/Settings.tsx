import { useContext, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, patch, post } from "../../lib/api";
import type { Rank } from "../../lib/types";
import { Card, errText, MeContext, PageHead, Tag, useAction } from "../../ui";

interface Settings {
  activityChannelId: string | null; archiveCategoryId: string | null; approvalRoleId: string | null;
  exceptionsChannelId: string | null; exceptionsRoleId: string | null; talkBoardChannelId: string | null;
  staffBaseRoleIds: string[]; channelAccessRoleIds: string[];
  logChannels: Record<string, string | null>;
  dm: Record<"warnGiven" | "warnRemoved" | "warnExpired" | "rankChanged" | "rankHold", boolean>;
  weeklyReport: { enabled: boolean; day: number; hour: number };
  warnExpiryDays: Record<"SINGLE" | "DOUBLE" | "PRE_REMOVAL", number | null>;
  warnWeight: Record<"SINGLE" | "DOUBLE" | "PRE_REMOVAL", number>;
  alertWeightThreshold: number; expiryReminderDays: number;
  activityThresholds: { active: number; partial: number };
  activityStreak: { enabled: boolean; weeks: number };
  talkNeeds: { enabled: boolean; seriousWeeks: number };
  /** source וכו' חסרים בשרת בגרסה ישנה */
  mgmt: { adminRoleId: string | null; ignoredRoleIds?: string[]; excludedRoleIds: string[]; source?: MgmtSource; secondRoleIds?: string[]; secondExcludedRoleIds?: string[] };
  promoActiveWeeks: number;
  secondGuild: { guildId: string | null };
  activitySource: { enabled: boolean; dryRun: boolean; reportsChannelId: string | null; ticketsChannelId: string | null; reportsAuthorId: string | null; ticketsAuthorId: string | null };
  mirror: { enabled: boolean; since: string | null; blacklistRoleId: string | null; channels: Record<MirrorKind, string | null> };
  /** חסר בשרת בגרסה ישנה */
  ai?: AiSettings;
}
interface AiSettings { enabled: boolean; model: string; monthlyUsd: number; dailyPerUser: number }
const AI_MODELS = [
  { id: "claude-haiku-5-5", label: "Haiku 5.5: הכי זול, מספיק לרוב השאלות (בערך $0.002 לשאלה)" },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5: מדויק יותר בשאלות מסובכות (בערך $0.02 לשאלה)" },
  { id: "claude-opus-5-5", label: "Opus 5.5: הכי חכם (בערך $0.04 לשאלה)" },
];
const MIRROR_KINDS = ["warnings", "mgmtWarnings", "blacklist", "promote", "demote", "talks", "trainings", "teleports", "events"] as const;
type MirrorKind = (typeof MIRROR_KINDS)[number];
type MgmtSource = "main" | "second";
interface Config { ranks: Rank[]; settings: Settings; logKinds: string[] }
interface Role { id: string; name: string; position: number; managed: boolean }
interface Channel { id: string; name: string; type: number; parentId: string | null }

const LOG_LABEL: Record<string, string> = {
  errors: "שגיאות", join: "הכנסות לצוות", promote: "העלאות בדרגה", demote: "הורדות והסרות", warnings: "אזהרות",
  blacklist: "רשימה שחורה", leaves: "היעדרויות", maintenance: "הגדרות ותחזוקה", leaveRequests: "בקשות היעדרות",
};
const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const WARN = { SINGLE: "רגילה", DOUBLE: "כפולה", PRE_REMOVAL: "לפני העפה" } as const;
const DM = { warnGiven: "מתן אזהרה", warnRemoved: "הסרת אזהרה", warnExpired: "תפוגת אזהרה", rankChanged: "שינוי דרגה", rankHold: "עיכוב דרגה" } as const;

export function SettingsPage() {
  const cfg = useQuery({ queryKey: ["config"], queryFn: () => api<Config>("/admin/config") });
  const roles = useQuery({ queryKey: ["discord-roles"], queryFn: () => api<Role[]>("/admin/discord/roles"), staleTime: 300_000 });
  const channels = useQuery({ queryKey: ["discord-channels"], queryFn: () => api<Channel[]>("/admin/discord/channels"), staleTime: 300_000 });
  if (!cfg.data) return <PageHead title="הגדרות" sub="טוען..." />;
  const roleList = (roles.data ?? []).filter((r) => !r.managed && r.name !== "@everyone").sort((a, b) => b.position - a.position);
  const text = (channels.data ?? []).filter((c) => c.type === 0 || c.type === 5);
  const cats = (channels.data ?? []).filter((c) => c.type === 4);
  return (
    <>
      <PageHead title="הגדרות" sub="רול הניהול וערוץ ההתראות נקבעים ב-/setup בדיסקורד." />
      <h2 className="card-title" style={{ margin: "8px 0 12px" }}>דרגות</h2>
      <div className="grid-2">{cfg.data.ranks.map((r) => <RankCard key={r.key} rank={r} roles={roleList} cats={cats} />)}</div>
      <SettingsForm s={cfg.data.settings} logKinds={cfg.data.logKinds} roles={roleList} text={text} cats={cats} />
      <MgmtSettings s={cfg.data.settings} roles={roleList} />
      <SecondServerCard s={cfg.data.settings} />
      {cfg.data.settings.ai && <AiCard s={cfg.data.settings.ai} />}
    </>
  );
}

const Pick = ({ value, onChange, items, empty = "לא מוגדר" }: { value: string | null; onChange: (v: string | null) => void; items: { id: string; name: string }[]; empty?: string }) => (
  <select value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
    <option value="">{empty}</option>
    {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
    {value && !items.some((i) => i.id === value) && <option value={value}>{value} (לא נמצא בשרת)</option>}
  </select>
);

const MIRROR_LABEL: Record<MirrorKind, string> = {
  warnings: "אזהרות", mgmtWarnings: "אזהרות הנהלה", blacklist: "רשימה שחורה", promote: "קידומים", demote: "הורדות", talks: "שיחות", trainings: "הדרכות", teleports: "שיגורים", events: "התפקדות איוונטים",
};

/** עוזר ה-AI: עולה כסף לכל שאלה, ולכן רק הבעלים קובעים תקציב ומודל. מי משתמש: בעמוד ההרשאות */
function AiCard({ s }: { s: AiSettings }) {
  const act = useAction();
  const owner = !!useContext(MeContext)?.owner;
  const [ai, setAi] = useState(s);
  useEffect(() => setAi(s), [s]);
  return (
    <Card className="mt" tone="info" title="🤖 עוזר AI"
      desc="שאלות על הנתונים, בקריאה בלבד. כל אחד רואה רק את מי שבדרגה נמוכה ממנו. מי יכול לשאול: בעמוד ההרשאות (בהתחלה רק הבעלים).">
      <form className="form" onSubmit={(e) => { e.preventDefault(); void act(() => patch("/admin/config/settings", { ai }), "הגדרות העוזר נשמרו."); }}>
        <label className="check"><input type="checkbox" disabled={!owner} checked={ai.enabled} onChange={(e) => setAi({ ...ai, enabled: e.target.checked })} /> פעיל</label>
        <label className="lbl">מודל
          <select disabled={!owner} value={ai.model} onChange={(e) => setAi({ ...ai, model: e.target.value })}>
            {AI_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </label>
        <div className="inline">
          <label className="lbl">תקרה לחודש (דולר)
            <input type="number" min={0} max={1000} step={1} disabled={!owner} value={ai.monthlyUsd} onChange={(e) => setAi({ ...ai, monthlyUsd: Number(e.target.value) })} />
          </label>
          <label className="lbl">שאלות לאדם ביום
            <input type="number" min={1} max={500} disabled={!owner} value={ai.dailyPerUser} onChange={(e) => setAi({ ...ai, dailyPerUser: Number(e.target.value) })} />
          </label>
        </div>
        <p className="hint">כשמגיעים לתקרה העוזר נעצר עד 1 לחודש. כדאי להגדיר גם מגבלת הוצאה בחשבון ה-API עצמו (platform.claude.com), כגיבוי.</p>
        {owner ? <div className="btns"><button className="btn primary">שמירה</button></div> : <p className="hint">רק הבעלים יכולים לשנות את ההגדרות האלה.</p>}
      </form>
    </Card>
  );
}

/** השרת השני: קריאת טבלאות פעילות והתפקדויות. הכול כבוי עד שמפעילים כאן. */
function SecondServerCard({ s }: { s: Settings }) {
  const act = useAction();
  const [guildId, setGuildId] = useState(s.secondGuild.guildId ?? "");
  const [source, setSource] = useState(s.activitySource);
  const [mirror, setMirror] = useState(s.mirror);
  useEffect(() => { setGuildId(s.secondGuild.guildId ?? ""); setSource(s.activitySource); setMirror(s.mirror); }, [s]);
  const list = useQuery({
    queryKey: ["second-guild-channels", s.secondGuild.guildId],
    queryFn: () => api<{ joined: boolean; channels: Channel[] }>("/admin/discord/second-guild/channels"),
    enabled: !!s.secondGuild.guildId,
  });
  const joined = !!list.data?.joined;
  const items = (list.data?.channels ?? []).filter((c) => c.type === 0 || c.type === 5).map((c) => ({ id: c.id, name: `#${c.name}` }));
  const save = (part: object, ok: string) => void act(() => patch("/admin/config/settings", part), ok);
  return (
    <div className="grid-2 mt">
      <Card tone="info" title="🔗 שרת שני" desc="רק הבעלים יכולים לקבוע את השרת.">
        <form className="form" onSubmit={(e) => { e.preventDefault(); save({ secondGuild: { guildId: guildId || null } }, "השרת נשמר."); }}>
          <label className="lbl">מזהה השרת השני
            <input dir="ltr" inputMode="numeric" pattern="\d{17,20}" value={guildId} onChange={(e) => setGuildId(e.target.value.trim())} />
          </label>
          {s.secondGuild.guildId && !joined && !list.isLoading && <p className="hint" role="status">הבוט עוד לא בשרת הזה. אחרי שהוא ייכנס, יופיעו כאן הערוצים שלו.</p>}
          <div className="btns"><button className="btn primary">שמירה</button></div>
        </form>
        <form className="form mt" onSubmit={(e) => { e.preventDefault(); save({ activitySource: source }, "קריאת הטבלאות נשמרה."); }}>
          <h3 className="card-title">קריאת טבלאות פעילות כל 5 דקות</h3>
          <label className="check"><input type="checkbox" checked={source.enabled} onChange={(e) => setSource({ ...source, enabled: e.target.checked })} /> פעיל</label>
          <label className="check"><input type="checkbox" checked={source.dryRun} onChange={(e) => setSource({ ...source, dryRun: e.target.checked })} /> ניסיון: רק לרשום מה היה מעדכן, בלי לשנות נתונים</label>
          <label className="lbl">ערוץ טבלת הרפורטים<Pick value={source.reportsChannelId} onChange={(v) => setSource({ ...source, reportsChannelId: v })} items={items} /></label>
          <label className="lbl">ערוץ טבלת הטיקטים<Pick value={source.ticketsChannelId} onChange={(v) => setSource({ ...source, ticketsChannelId: v })} items={items} /></label>
          <label className="lbl">מזהה הבוט שמפרסם את הרפורטים
            <input dir="ltr" inputMode="numeric" pattern="\d{17,20}" value={source.reportsAuthorId ?? ""} onChange={(e) => setSource({ ...source, reportsAuthorId: e.target.value.trim() || null })} />
          </label>
          <label className="lbl">מזהה הבוט שמפרסם את הטיקטים
            <input dir="ltr" inputMode="numeric" pattern="\d{17,20}" value={source.ticketsAuthorId ?? ""} onChange={(e) => setSource({ ...source, ticketsAuthorId: e.target.value.trim() || null })} />
          </label>
          <div className="btns"><button className="btn primary">שמירה</button></div>
        </form>
      </Card>
      <Card tone="info" title="📣 התפקדויות בשרת השני" desc="רק פעולות מרגע ההפעלה נשלחות. ערוץ שלא נבחר לא מקבל כלום. ערוץ שפתוח לכולם נחסם.">
        <form className="form" onSubmit={(e) => { e.preventDefault(); const { since: _since, ...body } = mirror; save({ mirror: body }, "ההתפקדויות נשמרו."); }}>
          <label className="check"><input type="checkbox" checked={mirror.enabled} onChange={(e) => setMirror({ ...mirror, enabled: e.target.checked })} /> פעיל</label>
          {MIRROR_KINDS.map((k) => (
            <label className="lbl" key={k}>{MIRROR_LABEL[k]}
              <Pick value={mirror.channels[k]} onChange={(v) => setMirror({ ...mirror, channels: { ...mirror.channels, [k]: v } })} items={items} />
            </label>
          ))}
          <label className="lbl">מזהה הרול שמתויג ברשימה השחורה
            <input dir="ltr" inputMode="numeric" pattern="\d{17,20}" value={mirror.blacklistRoleId ?? ""} onChange={(e) => setMirror({ ...mirror, blacklistRoleId: e.target.value.trim() || null })} />
          </label>
          <div className="btns"><button className="btn primary">שמירה</button></div>
        </form>
      </Card>
    </div>
  );
}

function RankCard({ rank, roles, cats }: { rank: Rank; roles: Role[]; cats: Channel[] }) {
  const act = useAction();
  const [r, setR] = useState(rank);
  useEffect(() => setR(rank), [rank]);
  const num = (k: keyof Rank) => (e: React.ChangeEvent<HTMLInputElement>) => setR({ ...r, [k]: Number(e.target.value) });
  return (
    <Card tone="gold" title={rank.displayName} actions={<span className="meta">רמה {rank.level}</span>}>
      <form className="form" onSubmit={(e) => {
        e.preventDefault();
        const { key: _k, level: _l, ...body } = r;
        void act(() => patch(`/admin/config/ranks/${rank.key}`, body), `הדרגה ${r.displayName} עודכנה. להחלה על הצוות הקיים: סנכרון בעמוד מצב המערכת.`);
      }}>
        <div className="inline">
          <label className="lbl">שם תצוגה<input required maxLength={40} value={r.displayName} onChange={(e) => setR({ ...r, displayName: e.target.value })} /></label>
          <label className="lbl">קידומת כינוי<input maxLength={10} value={r.nickPrefix} onChange={(e) => setR({ ...r, nickPrefix: e.target.value })} /></label>
          <label className="lbl">סיומת חדר<input maxLength={30} value={r.channelSuffix} onChange={(e) => setR({ ...r, channelSuffix: e.target.value })} /></label>
        </div>
        <div className="inline">
          <label className="lbl">רול הדרגה<Pick value={r.roleId} onChange={(roleId) => setR({ ...r, roleId })} items={roles} /></label>
          <label className="lbl">קטגוריית חדרים<Pick value={r.categoryId} onChange={(categoryId) => setR({ ...r, categoryId })} items={cats} /></label>
        </div>
        <div className="inline">
          <label className="lbl">ימים מינימום לקידום<input type="number" min={0} value={r.minDaysForPromo} onChange={num("minDaysForPromo")} /></label>
          <label className="lbl">מינימום רפורטים בשבוע<input type="number" min={0} value={r.minReports} onChange={num("minReports")} /></label>
          <label className="lbl">מינימום טיקטים בשבוע<input type="number" min={0} value={r.minTickets} onChange={num("minTickets")} /></label>
        </div>
        <label className="lbl">הערה לקידום לדרגה הזו (מידע בלבד, לא חוסם)
          <input maxLength={200} value={r.promoNote ?? ""} onChange={(e) => setR({ ...r, promoNote: e.target.value })} placeholder="למשל: דורש אישור של הנהלת קהילה ומעלה" />
        </label>
        <div className="btns"><button className="btn primary">שמירה</button></div>
      </form>
    </Card>
  );
}

function SettingsForm(props: { s: Settings; logKinds: string[]; roles: Role[]; text: Channel[]; cats: Channel[] }) {
  const act = useAction();
  const [s, setS] = useState(props.s);
  useEffect(() => setS(props.s), [props.s]);
  const save = (part: Partial<Settings>, ok: string) => void act(() => patch("/admin/config/settings", part), ok);
  const textItems = props.text.map((c) => ({ id: c.id, name: `#${c.name}` }));
  return (
    <div className="grid-2 mt">
      <Card tone="info" title="ערוצים ורולים">
        <form className="form" onSubmit={(e) => { e.preventDefault(); save({ activityChannelId: s.activityChannelId, archiveCategoryId: s.archiveCategoryId, staffBaseRoleIds: s.staffBaseRoleIds, channelAccessRoleIds: s.channelAccessRoleIds, approvalRoleId: s.approvalRoleId, exceptionsChannelId: s.exceptionsChannelId, exceptionsRoleId: s.exceptionsRoleId }, "ההגדרות נשמרו."); }}>
          <label className="lbl">ערוץ טבלאות הפעילות<Pick value={s.activityChannelId} onChange={(v) => setS({ ...s, activityChannelId: v })} items={textItems} /></label>
          <label className="lbl">קטגוריית ארכיון לחדרים<Pick value={s.archiveCategoryId} onChange={(v) => setS({ ...s, archiveCategoryId: v })} items={props.cats} /></label>
          <label className="lbl">רול שכל חבר צוות מקבל<Pick value={s.staffBaseRoleIds[0] ?? null} onChange={(v) => setS({ ...s, staffBaseRoleIds: v ? [v] : [] })} items={props.roles} /></label>
          <label className="lbl">רול שרואה את כל החדרים האישיים<Pick value={s.channelAccessRoleIds[0] ?? null} onChange={(v) => setS({ ...s, channelAccessRoleIds: v ? [v] : [] })} items={props.roles} empty="בלי רול נוסף" /></label>
          <label className="lbl">רול שמתויג בכל מה שמחכה לאישור הנהלה<Pick value={s.approvalRoleId} onChange={(v) => setS({ ...s, approvalRoleId: v })} items={props.roles} empty="בלי תיוג" /></label>
          <label className="lbl">ערוץ חריגים (רשימה שחורה, עיכובים, קידום מוקדם)<Pick value={s.exceptionsChannelId} onChange={(v) => setS({ ...s, exceptionsChannelId: v })} items={textItems} empty="בלי ערוץ חריגים" /></label>
          <label className="lbl">רול שמתויג בערוץ החריגים<Pick value={s.exceptionsRoleId} onChange={(v) => setS({ ...s, exceptionsRoleId: v })} items={props.roles} empty="בלי תיוג" /></label>
          <div className="btns"><button className="btn primary">שמירה</button></div>
        </form>
      </Card>

      <Card tone="info" title="ערוצי לוג" desc="יצירת ערוצים חסרים: /config logs בדיסקורד.">
        <form className="form mt" onSubmit={(e) => { e.preventDefault(); save({ logChannels: s.logChannels }, "ערוצי הלוג נשמרו."); }}>
          {props.logKinds.map((k) => (
            <label className="lbl" key={k}>{LOG_LABEL[k] ?? k}<Pick value={s.logChannels[k] ?? null} onChange={(v) => setS({ ...s, logChannels: { ...s.logChannels, [k]: v } })} items={textItems} /></label>
          ))}
          <div className="btns"><button className="btn primary">שמירה</button></div>
        </form>
      </Card>

      <Card tone="neutral" title="הודעות פרטיות לצוות">
        <form className="form" onSubmit={(e) => { e.preventDefault(); save({ dm: s.dm }, "ההגדרות נשמרו."); }}>
          {(Object.keys(DM) as (keyof typeof DM)[]).map((k) => (
            <label className="check" key={k}><input type="checkbox" checked={s.dm[k]} onChange={(e) => setS({ ...s, dm: { ...s.dm, [k]: e.target.checked } })} /> {DM[k]}</label>
          ))}
          <div className="btns"><button className="btn primary">שמירה</button></div>
        </form>
      </Card>

      <Card tone="neutral" title="דוח שבועי">
        <form className="form" onSubmit={(e) => { e.preventDefault(); save({ weeklyReport: s.weeklyReport }, "ההגדרות נשמרו."); }}>
          <label className="check"><input type="checkbox" checked={s.weeklyReport.enabled} onChange={(e) => setS({ ...s, weeklyReport: { ...s.weeklyReport, enabled: e.target.checked } })} /> לשלוח דוח שבועי לערוץ הדוחות</label>
          <div className="inline">
            <label className="lbl">יום<select value={s.weeklyReport.day} onChange={(e) => setS({ ...s, weeklyReport: { ...s.weeklyReport, day: Number(e.target.value) } })}>{DAYS.map((d, i) => <option key={i} value={i}>{d}</option>)}</select></label>
            <label className="lbl">שעה<input type="number" min={0} max={23} value={s.weeklyReport.hour} onChange={(e) => setS({ ...s, weeklyReport: { ...s.weeklyReport, hour: Number(e.target.value) } })} /></label>
          </div>
          <div className="btns"><button className="btn primary">שמירה</button></div>
        </form>
      </Card>

      <Card tone="warning" title="אזהרות">
        <form className="form" onSubmit={(e) => { e.preventDefault(); save({ warnExpiryDays: s.warnExpiryDays, warnWeight: s.warnWeight, alertWeightThreshold: s.alertWeightThreshold, expiryReminderDays: s.expiryReminderDays }, "ההגדרות נשמרו."); }}>
          {(Object.keys(WARN) as (keyof typeof WARN)[]).map((k) => (
            <div className="inline" key={k}>
              <label className="lbl">{WARN[k]}: ימים עד שתרד (ריק = ללא תפוגה)<input type="number" min={1} value={s.warnExpiryDays[k] ?? ""} onChange={(e) => setS({ ...s, warnExpiryDays: { ...s.warnExpiryDays, [k]: e.target.value ? Number(e.target.value) : null } })} /></label>
              <label className="lbl">משקל<input type="number" min={0} value={s.warnWeight[k]} onChange={(e) => setS({ ...s, warnWeight: { ...s.warnWeight, [k]: Number(e.target.value) } })} /></label>
            </div>
          ))}
          <div className="inline">
            <label className="lbl">סף משקל להתראה להנהלה<input type="number" min={1} value={s.alertWeightThreshold} onChange={(e) => setS({ ...s, alertWeightThreshold: Number(e.target.value) })} /></label>
            <label className="lbl">תזכורת לפני תפוגה (ימים)<input type="number" min={0} value={s.expiryReminderDays} onChange={(e) => setS({ ...s, expiryReminderDays: Number(e.target.value) })} /></label>
          </div>
          <div className="btns"><button className="btn primary">שמירה</button></div>
        </form>
      </Card>

      <Card tone="success" title="ספי פעילות">
        <form className="form" onSubmit={(e) => { e.preventDefault(); save({ activityThresholds: s.activityThresholds, activityStreak: s.activityStreak, promoActiveWeeks: s.promoActiveWeeks }, "ההגדרות נשמרו."); }}>
          <div className="inline">
            <label className="lbl">פעיל מ-(%)<input type="number" min={1} max={100} value={s.activityThresholds.active} onChange={(e) => setS({ ...s, activityThresholds: { ...s.activityThresholds, active: Number(e.target.value) } })} /></label>
            <label className="lbl">פעיל חלקית מ-(%)<input type="number" min={0} max={100} value={s.activityThresholds.partial} onChange={(e) => setS({ ...s, activityThresholds: { ...s.activityThresholds, partial: Number(e.target.value) } })} /></label>
          </div>
          <p className="hint">האחוז הוא ממוצע המדדים מול המינימום של הדרגה, וכל מדד עד 100%.</p>
          <div className="inline">
            <label className="lbl">התראה אחרי X שבועות ברצף מתחת למינימום<input type="number" min={1} max={12} value={s.activityStreak.weeks} onChange={(e) => setS({ ...s, activityStreak: { ...s.activityStreak, weeks: Number(e.target.value) } })} /></label>
            <label className="check"><input type="checkbox" checked={s.activityStreak.enabled} onChange={(e) => setS({ ...s, activityStreak: { ...s.activityStreak, enabled: e.target.checked } })} /> לשלוח את ההתראה</label>
          </div>
          <label className="lbl">קידום: אזהרה אם לא היה פעיל ב-X השבועות האחרונים (0 = בלי בדיקה)<input type="number" min={0} max={12} value={s.promoActiveWeeks} onChange={(e) => setS({ ...s, promoActiveWeeks: Number(e.target.value) })} /></label>
          <p className="hint">ההתראה על שבועות ברצף נשלחת לערוץ ההתראות כשמתחיל שבוע חדש. בקידום של מי שלא היה פעיל מופיעה אזהרה עם אפשרות לקדם בכל זאת, ומי שקידם ידנית בדיסקורד מקבל הודעה פרטית.</p>
          <div className="btns"><button className="btn primary">שמירה</button></div>
        </form>
      </Card>

      <Card tone="warning" title="🗣️ צריכים שיחה" desc="אחרי כל איפוס, כל מי שלא עבר את המינימום באותו שבוע נכנס לבד לרשימה. מי שבהיעדרות, לא סלוט או הוסר לא נכנס.">
        <form className="form" onSubmit={(e) => { e.preventDefault(); save({ talkNeeds: s.talkNeeds, talkBoardChannelId: s.talkBoardChannelId }, "ההגדרות נשמרו."); }}>
          <label className="check"><input type="checkbox" checked={s.talkNeeds.enabled} onChange={(e) => setS({ ...s, talkNeeds: { ...s.talkNeeds, enabled: e.target.checked } })} /> להוסיף אוטומטית את מי שלא עבר מינימום</label>
          <label className="lbl">"חמור" (למעלה ברשימה) אחרי X שבועות ברצף בלי מינימום
            <input type="number" min={2} max={12} value={s.talkNeeds.seriousWeeks} onChange={(e) => setS({ ...s, talkNeeds: { ...s.talkNeeds, seriousWeeks: Number(e.target.value) } })} />
          </label>
          <p className="hint">"חמור" גם כשיש אזהרות פעילות במשקל 2 ומעלה, או אזהרת "לפני הסרה" פעילה. כיבוי והפעלה מחדש: ההוספה מתחילה מהאיפוס הבא, ולא מהשבועות שעברו בינתיים.</p>
          <label className="lbl">ערוץ ההודעה בדיסקורד (עם תפריט הסימון, בלי התראות)<Pick value={s.talkBoardChannelId} onChange={(v) => setS({ ...s, talkBoardChannelId: v })} items={textItems} empty="בלי הודעה בדיסקורד" /></label>
          <div className="btns"><button className="btn primary">שמירה</button></div>
        </form>
      </Card>
    </div>
  );
}

interface PreviewRow { discordId: string; name: string; roleName: string | null }
interface MgmtPreview {
  source: MgmtSource; total: number; staying: number;
  joining: PreviewRow[]; changing: (PreviewRow & { fromRoleName: string | null })[]; leaving: PreviewRow[];
}

/** שמות עם הדרגה, ועד 30. השאר כמספר */
function names<T extends PreviewRow>(rows: T[], role: (r: T) => string | null = (r) => r.roleName) {
  return rows.slice(0, 30).map((r) => `${r.name}${role(r) ? ` (${role(r)})` : ""}`).join(", ") + (rows.length > 30 ? ` ועוד ${rows.length - 30}` : "");
}

/** הנהלה (מעל הצוות): מי מנהל את האזהרות שלהם, מאיזה שרת נקבע מי הנהלה, ואילו רולים נחשבים */
function MgmtSettings({ s, roles }: { s: Settings; roles: Role[] }) {
  const act = useAction();
  const saved = {
    adminRoleId: s.mgmt?.adminRoleId ?? null, ignoredRoleIds: s.mgmt?.ignoredRoleIds ?? [], excludedRoleIds: s.mgmt?.excludedRoleIds ?? [],
    source: s.mgmt?.source ?? "main", secondRoleIds: s.mgmt?.secondRoleIds ?? [], secondExcludedRoleIds: s.mgmt?.secondExcludedRoleIds ?? [],
  };
  const [m, setM] = useState(saved);
  const [preview, setPreview] = useState<{ form: string; data: MgmtPreview } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const second = m.source === "second";
  const secondRoles = useQuery({
    queryKey: ["second-guild-roles", s.secondGuild.guildId],
    queryFn: () => api<{ joined: boolean; roles: Role[] }>("/admin/discord/second-guild/roles"),
    enabled: second && !!s.secondGuild.guildId,
    staleTime: 300_000,
  });
  const secondList = (secondRoles.data?.roles ?? []).filter((r) => !r.managed && r.name !== "@everyone").sort((a, b) => b.position - a.position);
  type ListKey = "ignoredRoleIds" | "excludedRoleIds" | "secondRoleIds" | "secondExcludedRoleIds";
  const toggle = (key: ListKey, id: string) =>
    setM({ ...m, [key]: m[key].includes(id) ? m[key].filter((x) => x !== id) : [...m[key], id] });
  const checks = (key: ListKey, list: Role[]) => (
    <div className="checks">
      {list.map((r) => (
        <label key={r.id} className="check"><input type="checkbox" checked={m[key].includes(r.id)} onChange={() => toggle(key, r.id)} /> {r.name}</label>
      ))}
    </div>
  );
  // שינוי המקור או הרולים בשרת השני יכול להוציא הרבה אנשים מההנהלה: קודם רואים מה ישתנה
  const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const risky = m.source !== saved.source || (second && (!sameSet(m.secondRoleIds, saved.secondRoleIds) || !sameSet(m.secondExcludedRoleIds, saved.secondExcludedRoleIds)));
  const form = JSON.stringify(m);
  const fresh = preview?.form === form ? preview.data : null;
  const runPreview = async () => {
    setPreviewing(true); setPreviewError(null);
    try { setPreview({ form, data: await post<MgmtPreview>("/admin/config/mgmt-preview", m) }); } catch (e) { setPreviewError(errText(e)); } finally { setPreviewing(false); }
  };
  const save = async () => {
    if (await act(() => patch("/admin/config/settings", { mgmt: m }), "הגדרות ההנהלה נשמרו. רשימת ההנהלה תתעדכן בעוד כמה שניות.")) setPreview(null);
  };
  return (
    <Card className="mt" tone="gold" title="👑 הנהלה (מעל הצוות)"
      desc={second
        ? "מי שיש לו אחד מהרולים שבחרת בשרת השני נחשב הנהלה, והדרגה שמוצגת לו היא הרול הנבחר הכי גבוה שלו. מתעדים לו דרגה ואזהרות בלבד: בדיסקורד לא נפתח לו חדר ולא ניתנים לו רולים."
        : "מי שהרול הכי גבוה שלו מעל רול הדרגה הגבוה של הצוות נחשב הנהלה, והדרגה שמוצגת לו היא תמיד הרול הכי גבוה שלו. מתעדים לו דרגה ואזהרות בלבד: בדיסקורד לא נפתח לו חדר ולא ניתנים לו רולים."}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label className="lbl">לפי מה נקבע מי הנהלה
          <select value={m.source} onChange={(e) => setM({ ...m, source: e.target.value as MgmtSource })}>
            <option value="main">מעל הצוות בשרת הראשי</option>
            <option value="second" disabled={!s.secondGuild.guildId}>לפי רולים שבוחרים בשרת השני{s.secondGuild.guildId ? "" : " (צריך קודם לקבוע שרת שני)"}</option>
          </select>
        </label>
        <label className="lbl">מנהל קהילה: מהרול הזה ומעלה (בשרת הראשי) מנהלים את אזהרות ההנהלה
          <Pick value={m.adminRoleId} onChange={(v) => setM({ ...m, adminRoleId: v })} items={roles} empty="לא מוגדר (רק הבעלים)" />
        </label>
        {second ? (
          <>
            {secondRoles.data && !secondRoles.data.joined && <p className="hint" role="status">הבוט עוד לא בשרת השני, ולכן אי אפשר לבחור את הרולים שלו.</p>}
            {secondRoles.isLoading && <p className="hint">טוען את הרולים של השרת השני...</p>}
            <fieldset className="lbl">
              <legend>רולים בשרת השני שנחשבים הנהלה. הדרגה שמוצגת היא הרול הנבחר הכי גבוה של האדם</legend>
              {checks("secondRoleIds", secondList)}
            </fieldset>
            <fieldset className="lbl">
              <legend>מי שיש לו אחד מהרולים האלה בשרת השני לא מופיע בהנהלה בכלל (למשל בעלים)</legend>
              {checks("secondExcludedRoleIds", secondList)}
            </fieldset>
          </>
        ) : (
          <>
            <fieldset className="lbl">
              <legend>רולי בוט: מתעלמים מהם לגמרי, לא נחשבים דרגה ולא מוצגים (למשל Main Access)</legend>
              {checks("ignoredRoleIds", roles)}
            </fieldset>
            <fieldset className="lbl">
              <legend>מי שיש לו אחד מהרולים האלה לא מופיע בהנהלה בכלל (למשל בעלים)</legend>
              {checks("excludedRoleIds", roles)}
            </fieldset>
          </>
        )}
        {fresh && (
          <div role="status">
            <h3 className="card-title">מה ישתנה בשמירה</h3>
            <div className="pill-row">
              <Tag tone="success">נכנסים: {fresh.joining.length}</Tag>
              <Tag tone="info">משנים דרגה: {fresh.changing.length}</Tag>
              <Tag>נשארים: {fresh.staying}</Tag>
              <Tag tone="danger">יוצאים: {fresh.leaving.length}</Tag>
            </div>
            {fresh.joining.length > 0 && <p className="hint">נכנסים: {names(fresh.joining)}</p>}
            {fresh.changing.length > 0 && <p className="hint">משנים דרגה: {names(fresh.changing, (r) => `${r.fromRoleName ?? "?"} ← ${r.roleName ?? "?"}`)}</p>}
            {fresh.leaving.length > 0 && <p className="hint">יוצאים: {names(fresh.leaving)}. מי שיוצא נשאר ברישום עם ההיסטוריה והאזהרות, אבל מאבד את מה שתלוי בהנהלה (למשל ניהול סבבי שיחות). אם יחזור, הוא יחזור עם אותו רישום.</p>}
          </div>
        )}
        {previewError && <p className="error-text" role="alert">{previewError}</p>}
        {risky && !fresh && <p className="hint">לפני שמירה צריך לראות בתצוגה המקדימה מי נכנס ומי יוצא מההנהלה.</p>}
        <div className="btns">
          <button className="btn" type="button" disabled={previewing} onClick={() => void runPreview()}>{previewing ? "בודק..." : "תצוגה מקדימה"}</button>
          <button className="btn primary" disabled={risky && !fresh}>שמירה</button>
        </div>
      </form>
    </Card>
  );
}
