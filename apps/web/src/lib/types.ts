/** צורות הנתונים שה-API מחזיר (packages/core/src/queries.ts ו-apps/api). */
export type Role = "manager" | "staff" | "none";
export type Activity = "ACTIVE" | "PARTIAL" | "INACTIVE";
export type Tone = "info" | "success" | "warning" | "danger" | "neutral";
export type Duration = "week" | "2weeks" | "month" | "3months" | "forever" | "custom";

export interface Me {
  user: { discordId: string; name: string; avatar: string | null };
  role: Role;
  /** הבעלים: תמיד מורשים להכול, והם היחידים שעורכים את ההרשאות */
  owner: boolean;
  /** מה מותר למחובר לפי מטריצת ההרשאות (השרת אוכף; האתר רק מסתיר) */
  perms: Perm[];
  /** רשומה פעילה בצוות (יש לו עמוד צוות אישי) */
  staff?: boolean;
  /** חבר הנהלה (מעל הצוות): רואה את אזהרות ההנהלה שלו באזור האישי */
  mgmtMember?: boolean;
  /** מנהל קהילה ומעלה: עמוד "הנהלה" לניהול אזהרות ההנהלה */
  mgmtAdmin?: boolean;
}

export type Perm =
  | "view" | "staff.add" | "staff.rank" | "staff.edit" | "staff.remove" | "warnings" | "absences" | "rankhold" | "rankhold.lock"
  | "blacklist" | "blacklist.lock" | "activity" | "message" | "message.mgmt" | "log" | "reports" | "export" | "maintenance" | "settings" | "system" | "content"
  | "talks" | "ai";

export interface Warning {
  id: string; number: number; type: "SINGLE" | "DOUBLE" | "PRE_REMOVAL"; typeLabel: string;
  reason: string; detail?: string | null; notes?: string | null; issuedAt: string; expiresAt: string | null; issuedBy?: string;
}

export interface Timeline {
  segments: { rankName: string; from: string; to: string | null; days: number; current: boolean; by?: string; source?: string }[];
  promo: {
    nextRankName: string | null; minDays: number; daysInRank: number; daysLeft: number; eligibleAt: string; blockers: string[];
    /** הערות בלבד, לא חוסמות: אישור נדרש לדרגה הבאה, וקידום לפני הזמן רק בחריג */
    note: string | null; earlyNote: string | null;
  };
}

export interface Numbers { reports: number | null; questions: number | null; tickets: number | null }
/** המינימום השבועי של הדרגה. 0 = הדרגה לא נמדדת לפי המדד הזה */
export interface Minimums { reports: number; tickets: number }

export interface MyProfile {
  discordId: string; niceName: string; rankName: string; status: string; activity: Activity; activityPct: number | null;
  notSlot: boolean; joinedAt: string; rankSince: string; score: number;
  warnings: Warning[];
  hold: { reason: string; createdAt: string; expiresAt: string | null; daysLeft: number | null } | null;
  timeline: Timeline;
  absences: {
    pending: { id: string; number: number; fromDate: string; toDate: string; reason: string; createdAt: string }[];
    leaves: { fromDate: string; toDate: string; reason: string | null }[];
  };
  numbers: Numbers;
  minimums: Minimums;
  /** צפיות בסיטים לפי שבוע. opinions: רק בעמוד חבר הצוות להנהלה */
  sits: SitHistory;
}

export interface SitHistory {
  weeks: { weekStart: string; watched: number; took: number }[];
  opinions?: { number: number; takerId: string; takerName: string | null; sits: number; opinion: string; createdAt: string }[];
}

export interface SitRow { discordId: string; name: string | null; sits: number; watches: number; helpers?: number }
export interface SitRecord {
  id: string; number: number; takerId: string; takerName: string | null; takerRank: string;
  helperId: string; helperName: string | null; sits: number; opinion: string; createdAt: string;
}
export interface SitWeekView {
  weeks: string[]; weekStart: string; canHide: boolean;
  helpers: SitRow[];
  takers: { rankKey: string; rankName: string; rows: SitRow[] }[];
  records: SitRecord[];
}

export interface StaffRow {
  discordId: string; niceName: string; rankKey: string; rankName: string; level: number; activity: Activity;
  activityPct: number | null; notSlot: boolean; notSlotReason: string | null; status: string; onLeave: boolean; held: boolean;
  joinedAt: string; rankSince: string;
}

/** תוצאת שבוע אחד (השבוע מתחיל בראשון). pct null = היעדרות */
export interface ActivityWeek {
  weekStart: string; rankKey: string; status: Activity; pct: number | null; onLeave: boolean;
  reports: number; questions: number; tickets: number; minReports: number; minTickets: number;
}

export interface StaffProfile extends Omit<MyProfile, "hold" | "absences" | "timeline"> {
  activityWeeks: ActivityWeek[];
  rankKey: string; notSlotReason: string | null; personalChannelId: string | null; weight: number;
  notes: { text: string; by: string; createdAt: string }[];
  hold: ({ number: number; reason: string; by: string; createdAt: string; expiresAt: string | null; daysLeft: number | null } & LockInfo) | null;
  absences: { pending: { id: string; number: number; fromDate: string; toDate: string; reason: string }[]; leaves: { fromDate: string; toDate: string; reason: string | null }[] };
  timeline: Timeline;  /** "צריכים שיחה" שנדרשו איתו (בלי מה שבוטל), מהחדש לישן */
  talkNeeds: TalkNeed[];
}

/** "צריכים שיחה" (packages/core/src/talkNeeds.ts) */
export interface TalkNeed {
  id: string; number: number; discordId: string;
  niceName: string | null; rankKey: string | null; rankName: string | null; rankLevel: number;
  serious: boolean; auto: boolean; weekStart: string | null; reason: string; plan: string;
  status: "OPEN" | "DONE" | "CANCELLED"; outcome: string | null; doneBy: string | null; doneAt: string | null; doneVia: "web" | "discord" | null;
  createdBy: string; createdAt: string;
  /** תזכורת שעוד לא נשלחה: מתי, ולמי (מי שקבע אותה) */
  remindAt?: string | null; remindTo?: string | null;
}
export interface TalkNeedsData {
  open: TalkNeed[]; done: TalkNeed[]; since: string;
  /** "ניהול שיחות": הוספה, סימון וביטול */
  canEdit: boolean;
  /** נבחר ערוץ להודעה בדיסקורד */
  channelSet: boolean;
  board: { channelId: string; messageId: string; postedAt: string } | null;
  /** שמות של מי שסימן והוסיף */
  names: Record<string, string>;
  /** חברי הצוות לבחירה בהוספה ידנית (רק למי שיכול להוסיף) */
  members?: { discordId: string; niceName: string; rankName: string }[];
}

/** בדיקת ID (packages/core/src/lookup.ts) */
export interface Lookup {
  discordId: string; state: "staff" | "removed" | "never";
  discordName: string | null; serverName: string | null; inServer: boolean;
  staff: {
    niceName: string; rankKey: string; rankName: string; status: string; joinedAt: string; rankSince: string;
    daysInTeam: number; daysInRank: number; activity: Activity; activityPct: number | null; notSlot: boolean; notSlotReason: string | null;
  } | null;
  warnings: { number: number; type: Warning["type"]; typeLabel: string; reason: string; issuedAt: string; expiresAt: string | null }[];
  leave: { fromDate: string; toDate: string; current: boolean } | null;
  rankHold: { number: number; reason: string; expiresAt: string | null; daysLeft: number | null } | null;
  blacklist: { active: { number: number; reason: string; expiresAt: string | null; daysLeft: number | null } | null; count: number };
  removals: { at: string; by: string; rank: string | null; reason: string | null }[];
  sits: { watched: number; took: number };
  talkNeed: { number: number; serious: boolean; reason: string; createdAt: string } | null;
  talksDone: number;
  /** רק למי שרואה את עמוד ההתפקדויות */
  records: { talks: number; trainings: number } | null;
  /** רק למי שרואה את עמוד ההנהלה */
  mgmt: { role: string | null; status: string; activeWarnings: number } | null;
}

/** "מה מחכה לך" בעמוד הסקירה */
export interface Waiting {
  talks: { open: number; serious: number };
  holdsEnding: { number: number; discordId: string; niceName: string; reason: string; expiresAt: string }[];
  warningsExpiring: { number: number; discordId: string; niceName: string; typeLabel: string; reason: string; expiresAt: string }[];
  promoEligible: number;
}

export interface Rank {
  key: string; displayName: string; roleId: string | null; nickPrefix: string; channelSuffix: string; categoryId: string | null;
  level: number; minDaysForPromo: number; minReports: number; minTickets: number;
  /** הערה למי שמתקדם לדרגה הזו (מידע בלבד) */
  promoNote: string | null;
}

/** אדם ברשימה בדוח (נתונים לאתר): אחוז השבוע, ימים בדרגה, עד מתי, הערה */
export interface NoticeItem { id: string; pct?: number; days?: number; until?: string; note?: string }
/** key / count / items: רק בדוחות מהגרסה הזו ואילך (בדוח ישן יש רק name ו-value) */
export interface NoticeField { name: string; value: string; inline?: boolean; key?: string; count?: number; items?: NoticeItem[] }

export interface Notice {
  tone: Tone; title: string; description?: string; fields?: NoticeField[];
}

/** נעילה: רק מי שבדרגה של הנועל ומעלה מוריד או פותח */
export interface LockInfo { locked: boolean; lockedBy: string | null; lockedAt: string | null; lockedRoleId: string | null; lockedRoleName?: string | null }

export interface HoldRow extends LockInfo {
  id: string; number: number; discordId: string; reason: string; by: string; createdAt: string; expiresAt: string | null; daysLeft: number | null;
}
export interface BlacklistRow extends HoldRow { name: string | null; staffRank: string | null }

/** בדיקה לפי Discord ID: GET /admin/blacklist/:id */
export interface BlacklistCheck {
  discordId: string;
  name: string | null;
  /** המשתמש בדיסקורד. null = אין משתמש עם ה-ID הזה. undefined = השרת לא בדק (גרסה ישנה של ה-API) */
  user?: { name: string } | null;
  staff: { niceName: string; rankKey: string; rankName: string; status: "ACTIVE" | "ON_LEAVE" | "REMOVED" } | null;
  active: (BlacklistRow & { byName: string | null; lockedByName: string | null }) | null;
  history: ({
    id: string; number: number; status: "active" | "lifted" | "expired"; reason: string; by: string; byName: string | null;
    staffRank: string | null; staffRankName: string | null; createdAt: string; expiresAt: string | null;
    liftedAt: string | null; liftedBy: string | null; liftedByName: string | null; liftWhy: string | null;
  } & LockInfo)[];
  total: number;
}
export interface RankHoldRow extends HoldRow { niceName: string; rankName: string }

export interface MemberActivity {
  discordId: string; niceName: string; rankName: string; pct: number; status: Activity; onLeave?: boolean;
  reports: number; questions: number; tickets: number;
  parts: { label: string; value: number; min: number; pct: number }[];
}
export interface Evaluation {
  error: string | null; results: MemberActivity[]; skipped: { discordId: string; niceName: string; why: string }[];
  reportsAt?: string; ticketsAt?: string;
}

export interface LogRow {
  id: string; at: string; source: "DISCORD" | "WEB" | "SYSTEM" | "IMPORT"; title: string;
  fields: { name: string; value: string; inline?: boolean }[];
  target: { id: string; name: string | null } | null;
  actor: { id: string; name: string | null };
}
export interface LogPage { rows: LogRow[]; next: string | null }

export interface TeamStats {
  staff: number; active: number; partial: number; inactive: number; notSlot: number; onLeave: number;
  warnings: number; holds: number; blacklist: number; promo: number;
}
export interface ReportListItem { id: string; createdAt: string; sentBy: string; stats: TeamStats }
export interface Stats {
  weeks: { start: string; joins: number; removals: number; warnings: number; promotions: number; leaves: number; blacklist: number }[];
  activity: { reports: { at: string; total: number }[]; tickets: { at: string; total: number }[] };
  team: (TeamStats & { at: string })[];
}

// ---------- הנהלה (מעל הצוות): תיעוד דרגה ואזהרות ----------

export interface MgmtWarningView {
  id: string; number: number; type: "SINGLE" | "DOUBLE" | "PRE_REMOVAL"; reason: string;
  issuedAt: string; expiresAt: string | null; expiryText?: string | null; active: boolean; removedAt: string | null; removeWhy: string | null;
  issuedBy?: string; removedBy?: string | null;
}

export interface MgmtRow {
  discordId: string; name: string; topRoleId: string | null; topRoleName: string | null; topRolePosition: number;
  activeWarnings: number; weight: number; score: number; canAct: boolean;
}

/** התפקדות אחת בהיסטוריה של חבר הנהלה */
export interface CheckinView {
  kind: "warnings" | "mgmtWarnings" | "blacklist" | "promote" | "demote" | "talks" | "trainings" | "sits";
  number: number | null; targets: string[]; targetNames: string[];
  role: "by" | "attended" | "trainer"; subject: string; at: string;
}

export interface MgmtProfile {
  discordId: string; name: string; status: "ACTIVE" | "REMOVED"; firstSeenAt: string;
  topRoleId: string | null; topRoleName: string | null; topRolePosition: number;
  weight: number; score: number; canAct: boolean;
  active: MgmtWarningView[]; past: MgmtWarningView[];
  history: { fromRoleName: string | null; toRoleName: string | null; changedAt: string }[];
}

export interface MyMgmt { topRoleName: string | null; weight: number; score: number; active: MgmtWarningView[]; past: MgmtWarningView[] }
