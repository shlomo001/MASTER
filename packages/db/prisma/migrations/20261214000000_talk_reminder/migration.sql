-- "צריכים שיחה": תזכורת בהודעה פרטית מהבוט. עמודות חדשות שאפשר להשאיר ריקות, כך שהגרסה הקודמת ממשיכה לעבוד.

-- AlterTable
ALTER TABLE "TalkNeed" ADD COLUMN     "remindAt" TIMESTAMP(3),
ADD COLUMN     "remindTo" TEXT,
ADD COLUMN     "remindedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "TalkNeed_remindAt_idx" ON "TalkNeed"("remindAt");
