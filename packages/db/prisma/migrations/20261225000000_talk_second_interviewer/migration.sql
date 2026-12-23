-- שיוך ידני בשיחות אישיות: אפשר לשייך חבר צוות לשני אחראים מההנהלה במקום אחד.
-- רק עמודה חדשה שאפשר להשאיר ריקה, כך שהגרסה הקודמת ממשיכה לעבוד ושום שיוך קיים לא משתנה.

-- AlterTable
ALTER TABLE "TalkAssignment" ADD COLUMN     "secondInterviewerId" TEXT;

-- CreateIndex
CREATE INDEX "TalkAssignment_secondInterviewerId_idx" ON "TalkAssignment"("secondInterviewerId");
