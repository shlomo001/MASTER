-- תורנות: מחזיקי רולים שמוציאים מההנהלה (למשל "בעלים"), כדי שיופיעו ברשימת הערבוב
ALTER TABLE "DutyConfig" ADD COLUMN "extras" JSONB NOT NULL DEFAULT '[]';
