-- טיקטים נדרשים רק מהלפר. מודרייטור, אדמין ואדמין ראשי נמדדים לפי רפורטים בלבד.
-- מאפס רק אם עדיין מוגדרת ברירת המחדל הישנה (25 / 20 / 15), כדי לא לדרוס ערך שהוגדר בכוונה.
UPDATE "RankConfig" SET "minTickets" = 0 WHERE "key" = 'moderator' AND "minTickets" = 25;
UPDATE "RankConfig" SET "minTickets" = 0 WHERE "key" = 'admin' AND "minTickets" = 20;
UPDATE "RankConfig" SET "minTickets" = 0 WHERE "key" = 'senior_admin' AND "minTickets" = 15;
