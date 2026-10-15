-- AlterTable
ALTER TABLE "RankConfig" ADD COLUMN     "promoNote" TEXT;

-- נוהל הקידומים של ההנהלה (15.10.2026): הלפר 3 שבועות, מודרייטור חודש, אדמין חודש וחצי.
-- קידום לאדמין ראשי רק באישור הנהלת קהילה ומעלה (מוצג כהערה, לא חוסם).
UPDATE "RankConfig" SET "minDaysForPromo" = 21 WHERE "key" = 'helper';
UPDATE "RankConfig" SET "minDaysForPromo" = 30 WHERE "key" = 'moderator';
UPDATE "RankConfig" SET "minDaysForPromo" = 45 WHERE "key" = 'admin';
UPDATE "RankConfig" SET "promoNote" = 'דורש אישור של הנהלת קהילה ומעלה' WHERE "key" = 'senior_admin';
