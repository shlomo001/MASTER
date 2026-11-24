-- עוזר ה-AI: מה הוא יכול לקרוא. רץ אחרי כל עדכון מבנה (packages/db/src/migrate.ts), אחרי drop.sql,
-- ולכן התצוגות תמיד תואמות את הטבלאות ולא חוסמות מיגרציות. משנים כאן, בלי מיגרציה.
--
-- שלוש שכבות במסד, בנוסף לבדיקת השאילתה ב-API (apps/api/src/ai/guard.ts):
-- 1. המשתמש ng_ai: בלי שום הרשאה על הטבלאות. רק SELECT על התצוגות בסכמה ai, ותמיד בטרנזקציה לקריאה בלבד.
-- 2. כל תצוגה מסננת לפי השואל: השורה של החיבור הזה ב-"AiViewer", שה-API כותב לפני כל שאילתה.
--    ל-ng_ai אין גישה לטבלה הזו, ולכן שאילתה לא יכולה לשנות את מה שהיא רואה. בלי שורה: הכול ריק.
-- 3. security_barrier: תנאי של השאילתה לא רץ על שורות שהתצוגה מסננת (גם לא דרך הודעת שגיאה).
--
-- לא קיים כאן בכלל, לאף אחד: התחברויות לאתר, הגדרות, התור, היסטוריית המיגרציות.
-- כל הזמנים בשעון ישראל (timestamp בלי אזור זמן), כמו שהם מוצגים באתר.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ng_ai') THEN
    -- בלי התחברות עד שמגדירים סיסמה (deploy/server/create-ai-role.sh)
    CREATE ROLE ng_ai NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO ng_ai', current_database());
END $$;

ALTER ROLE ng_ai CONNECTION LIMIT 4;
ALTER ROLE ng_ai SET default_transaction_read_only = on;
ALTER ROLE ng_ai SET statement_timeout = '5s';
ALTER ROLE ng_ai SET idle_in_transaction_session_timeout = '15s';
ALTER ROLE ng_ai SET search_path = ai;
ALTER ROLE ng_ai SET "TimeZone" = 'Asia/Jerusalem';

CREATE SCHEMA ai_internal;
REVOKE ALL ON SCHEMA ai_internal FROM PUBLIC;
CREATE SCHEMA ai;
REVOKE ALL ON SCHEMA ai FROM PUBLIC;

-- ---------- פנימי (ng_ai לא רואה) ----------

-- השואל של החיבור הזה. שורה שפג תוקפה לא נחשבת
CREATE VIEW ai_internal.viewer AS
SELECT * FROM public."AiViewer"
WHERE pid = pg_backend_pid() AND "expiresAt" > (now() AT TIME ZONE 'UTC');

-- חברי הצוות שהשואל רואה: כולם (בעלים והנהלה), או רק מי שבדרגה נמוכה ממנו, והוא עצמו
CREATE VIEW ai_internal.visible_staff AS
SELECT s.id, s."discordId"
FROM public."StaffMember" s
JOIN public."RankConfig" r ON r.key = s."rankKey"
CROSS JOIN ai_internal.viewer v
WHERE v."allStaff" OR s."discordId" = v."discordId" OR r.level < v."belowLevel";

-- שם לפי Discord ID, למי שביצע פעולה (נתן אזהרה, אישר היעדרות...)
CREATE VIEW ai_internal.names AS
SELECT s."discordId" AS discord_id, s."niceName" AS name FROM public."StaffMember" s
UNION ALL
SELECT m."discordId", m.name FROM public."MgmtMember" m
WHERE NOT EXISTS (SELECT 1 FROM public."StaffMember" s WHERE s."discordId" = m."discordId");

-- ---------- מה שהעוזר רואה ----------

CREATE VIEW ai.ranks WITH (security_barrier) AS
SELECT r.key AS rank_key, r."displayName" AS rank_name, r.level AS rank_level,
  r."minDaysForPromo" AS min_days_for_promo, r."minReports" AS min_reports, r."minTickets" AS min_tickets,
  r."promoNote" AS promo_note
FROM public."RankConfig" r
CROSS JOIN ai_internal.viewer v;

CREATE VIEW ai.staff WITH (security_barrier) AS
SELECT s."discordId" AS discord_id, s."niceName" AS name,
  s."rankKey" AS rank_key, r."displayName" AS rank_name, r.level AS rank_level,
  s.status::text AS status, s.activity::text AS activity, s."activityPct" AS activity_pct,
  s."activityUpdatedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS activity_updated_at,
  s."notSlot" AS not_slot, s."notSlotReason" AS not_slot_reason, s."manualScore" AS manual_score,
  s."joinedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS joined_at,
  s."rankSince" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS rank_since,
  current_date - (s."joinedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem')::date AS days_in_staff,
  current_date - (s."rankSince" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem')::date AS days_in_rank
FROM public."StaffMember" s
JOIN public."RankConfig" r ON r.key = s."rankKey"
JOIN ai_internal.visible_staff vs ON vs.id = s.id;

CREATE VIEW ai.rank_history WITH (security_barrier) AS
SELECT s."discordId" AS discord_id, s."niceName" AS name,
  h."fromRank" AS from_rank, h."toRank" AS to_rank,
  h."changedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS changed_at,
  h.by AS by_id, n.name AS by_name, h.source::text AS source, h.reason, h.notes
FROM public."RankHistory" h
JOIN public."StaffMember" s ON s.id = h."staffId"
JOIN ai_internal.visible_staff vs ON vs.id = s.id
LEFT JOIN ai_internal.names n ON n.discord_id = h.by;

CREATE VIEW ai.activity_weeks WITH (security_barrier) AS
SELECT s."discordId" AS discord_id, s."niceName" AS name,
  (w."weekStart" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem')::date AS week_start,
  w."rankKey" AS rank_key, w.status::text AS status, w.pct, w."onLeave" AS on_leave,
  w.reports, w.questions, w.tickets, w."minReports" AS min_reports, w."minTickets" AS min_tickets,
  (w."onLeave" OR w.pct IS NULL OR w.pct >= 100) AS passed_minimum
FROM public."ActivityWeek" w
JOIN public."StaffMember" s ON s.id = w."staffId"
JOIN ai_internal.visible_staff vs ON vs.id = s.id;

CREATE VIEW ai.warnings WITH (security_barrier) AS
SELECT w.number, s."discordId" AS discord_id, s."niceName" AS name,
  w.type::text AS type, w.reason, w.detail, w.notes,
  w."issuedBy" AS issued_by_id, n.name AS issued_by_name,
  w."issuedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS issued_at,
  w."expiresAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS expires_at,
  w.active, w."removedBy" AS removed_by_id,
  w."removedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS removed_at,
  w."removeWhy" AS remove_why
FROM public."Warning" w
JOIN public."StaffMember" s ON s.id = w."staffId"
JOIN ai_internal.visible_staff vs ON vs.id = s.id
LEFT JOIN ai_internal.names n ON n.discord_id = w."issuedBy";

CREATE VIEW ai.absences WITH (security_barrier) AS
SELECT s."discordId" AS discord_id, s."niceName" AS name,
  l."fromDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS from_date,
  l."toDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS to_date,
  l.reason, l."approvedBy" AS approved_by_id, n.name AS approved_by_name, l."endedEarly" AS ended_early
FROM public."Leave" l
JOIN public."StaffMember" s ON s.id = l."staffId"
JOIN ai_internal.visible_staff vs ON vs.id = s.id
LEFT JOIN ai_internal.names n ON n.discord_id = l."approvedBy";

CREATE VIEW ai.absence_requests WITH (security_barrier) AS
SELECT q.number, s."discordId" AS discord_id, s."niceName" AS name,
  q."fromDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS from_date,
  q."toDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS to_date,
  q.reason, q.status::text AS status, q."decidedBy" AS decided_by_id, n.name AS decided_by_name,
  q."decidedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS decided_at,
  q."denyReason" AS deny_reason,
  q."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS created_at
FROM public."LeaveRequest" q
JOIN public."StaffMember" s ON s.id = q."staffId"
JOIN ai_internal.visible_staff vs ON vs.id = s.id
LEFT JOIN ai_internal.names n ON n.discord_id = q."decidedBy";

CREATE VIEW ai.rank_holds WITH (security_barrier) AS
SELECT h.number, s."discordId" AS discord_id, s."niceName" AS name, h.reason,
  h.by AS by_id, n.name AS by_name,
  h."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS created_at,
  h."expiresAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS expires_at,
  h."liftedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS lifted_at,
  h."liftedBy" AS lifted_by_id, h."liftWhy" AS lift_why, h."lockedAt" IS NOT NULL AS locked,
  (h."liftedAt" IS NULL AND (h."expiresAt" IS NULL OR h."expiresAt" > (now() AT TIME ZONE 'UTC'))) AS active
FROM public."RankHold" h
JOIN public."StaffMember" s ON s.id = h."staffId"
JOIN ai_internal.visible_staff vs ON vs.id = s.id
LEFT JOIN ai_internal.names n ON n.discord_id = h.by;

CREATE VIEW ai.staff_notes WITH (security_barrier) AS
SELECT s."discordId" AS discord_id, s."niceName" AS name, t.text,
  t.by AS by_id, n.name AS by_name,
  t."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS created_at
FROM public."StaffNote" t
JOIN public."StaffMember" s ON s.id = t."staffId"
JOIN ai_internal.visible_staff vs ON vs.id = s.id
LEFT JOIN ai_internal.names n ON n.discord_id = t.by;

-- צפיות בסיטים: על מי שהשואל רואה, או שהשואל עצמו לקח
CREATE VIEW ai.sits WITH (security_barrier) AS
SELECT w.number, w."takerId" AS taker_id, nt.name AS taker_name, w."takerRank" AS taker_rank,
  w."helperId" AS helper_id, nh.name AS helper_name, w."helperRank" AS helper_rank,
  w.sits, w.opinion,
  (w."weekStart" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem')::date AS week_start,
  w."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS created_at
FROM public."SitWatch" w
CROSS JOIN ai_internal.viewer v
LEFT JOIN ai_internal.names nt ON nt.discord_id = w."takerId"
LEFT JOIN ai_internal.names nh ON nh.discord_id = w."helperId"
WHERE w."hiddenAt" IS NULL
  AND (v."allStaff" OR w."takerId" = v."discordId"
       OR EXISTS (SELECT 1 FROM ai_internal.visible_staff vs WHERE vs."discordId" = w."helperId"));

-- "צריכים שיחה": רק עם ההרשאה, ורק על מי שהשואל רואה. מה שבוטל (נוסף בטעות) לא מוצג
CREATE VIEW ai.talk_needs WITH (security_barrier) AS
SELECT t.number, t."discordId" AS discord_id, n.name,
  (t."weekStart" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem')::date AS week_start,
  t.auto, t.serious, t.reason, t.plan, t.status::text AS status, t.outcome,
  t."doneBy" AS done_by_id, nd.name AS done_by_name,
  t."doneAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS done_at,
  t."createdBy" AS created_by_id,
  t."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS created_at
FROM public."TalkNeed" t
CROSS JOIN ai_internal.viewer v
LEFT JOIN ai_internal.names n ON n.discord_id = t."discordId"
LEFT JOIN ai_internal.names nd ON nd.discord_id = t."doneBy"
WHERE v."talkNeeds" AND t.status <> 'CANCELLED'
  AND (v."allStaff" OR EXISTS (SELECT 1 FROM ai_internal.visible_staff vs WHERE vs."discordId" = t."discordId"));

-- שיחות והדרכות של ההנהלה: רק להנהלה ולבעלים
CREATE VIEW ai.talks WITH (security_barrier) AS
SELECT t.number, t."discordId" AS discord_id, n.name, t.subject, t.attendees AS attendee_ids, t.notes,
  t.by AS by_id, t."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS created_at
FROM public."StaffTalk" t
CROSS JOIN ai_internal.viewer v
LEFT JOIN ai_internal.names n ON n.discord_id = t."discordId"
WHERE v.talks AND t."hiddenAt" IS NULL;

CREATE VIEW ai.trainings WITH (security_barrier) AS
SELECT t.number, t."trainerId" AS trainer_id, n.name AS trainer_name, t.trainees AS trainee_ids, t.subject, t.notes,
  t.by AS by_id, t."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS created_at
FROM public."Training" t
CROSS JOIN ai_internal.viewer v
LEFT JOIN ai_internal.names n ON n.discord_id = t."trainerId"
WHERE v.talks AND t."hiddenAt" IS NULL;

CREATE VIEW ai.blacklist WITH (security_barrier) AS
SELECT b.number, b."discordId" AS discord_id, b.name, b."staffRank" AS staff_rank, b.reason, b.notes,
  b.by AS by_id, n.name AS by_name, b."approvedBy" AS approved_by_id,
  b."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS created_at,
  b."expiresAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS expires_at,
  b."liftedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS lifted_at,
  b."liftedBy" AS lifted_by_id, b."liftWhy" AS lift_why, b."lockedAt" IS NOT NULL AS locked,
  (b."liftedAt" IS NULL AND (b."expiresAt" IS NULL OR b."expiresAt" > (now() AT TIME ZONE 'UTC'))) AS active
FROM public."Blacklist" b
CROSS JOIN ai_internal.viewer v
LEFT JOIN ai_internal.names n ON n.discord_id = b.by
WHERE v.blacklist;

-- יומן הפעולות: בלי התחברויות ובלי שאלות לעוזר. פעולות של אזור ההנהלה, שיחות ו"צריכים שיחה" רק למי שרואה אותם
CREATE VIEW ai.audit_log WITH (security_barrier) AS
SELECT a.actor AS actor_id, n.name AS actor_name, a.source::text AS source, a.action, a.target, a.payload,
  a."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS created_at
FROM public."AuditLog" a
CROSS JOIN ai_internal.viewer v
LEFT JOIN ai_internal.names n ON n.discord_id = a.actor
WHERE v."auditLog"
  AND a.action NOT LIKE 'auth.%' AND a.action NOT LIKE 'ai.%'
  AND (v.mgmt OR a.action NOT LIKE 'mgmt.%')
  AND (v.talks OR (a.action NOT LIKE 'talk.%' AND a.action NOT LIKE 'training.%'))
  AND (v."talkNeeds" OR a.action NOT LIKE 'talkneed.%');

-- אזור ההנהלה: רק מי שהרול שלו נמוך משל השואל, והשואל עצמו
CREATE VIEW ai.mgmt_members WITH (security_barrier) AS
SELECT m."discordId" AS discord_id, m.name, m."topRoleName" AS top_role_name, m."topRolePosition" AS top_role_position,
  m.status::text AS status, m."firstSeenAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS first_seen_at
FROM public."MgmtMember" m
CROSS JOIN ai_internal.viewer v
WHERE v.mgmt AND (m."topRolePosition" < v."mgmtBelowPos" OR m."discordId" = v."discordId");

CREATE VIEW ai.mgmt_warnings WITH (security_barrier) AS
SELECT w.number, m."discordId" AS discord_id, m.name, w.type::text AS type, w.reason,
  w."issuedBy" AS issued_by_id, n.name AS issued_by_name,
  w."issuedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS issued_at,
  w."expiresAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS expires_at,
  w."expiryText" AS expiry_text, w.active, w."removedBy" AS removed_by_id,
  w."removedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS removed_at, w."removeWhy" AS remove_why
FROM public."MgmtWarning" w
JOIN public."MgmtMember" m ON m.id = w."memberId"
CROSS JOIN ai_internal.viewer v
LEFT JOIN ai_internal.names n ON n.discord_id = w."issuedBy"
WHERE v.mgmt AND (m."topRolePosition" < v."mgmtBelowPos" OR m."discordId" = v."discordId");

CREATE VIEW ai.mgmt_rank_history WITH (security_barrier) AS
SELECT m."discordId" AS discord_id, m.name, h."fromRoleName" AS from_role, h."toRoleName" AS to_role,
  h."changedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jerusalem' AS changed_at
FROM public."MgmtRankHistory" h
JOIN public."MgmtMember" m ON m.id = h."memberId"
CROSS JOIN ai_internal.viewer v
WHERE v.mgmt AND (m."topRolePosition" < v."mgmtBelowPos" OR m."discordId" = v."discordId");

-- ng_ai: רק קריאה, ורק מהתצוגות שלמעלה
GRANT USAGE ON SCHEMA ai TO ng_ai;
GRANT SELECT ON ALL TABLES IN SCHEMA ai TO ng_ai;
