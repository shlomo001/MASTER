-- שיחות אישיות: שיוך ידני לכמה אחראים מההנהלה (רשימה אחת במקום אחראי + אחראי שני),
-- ונעילה של חבר צוות בזמן שמישהו מההנהלה באמצע שיחה איתו.
-- השיוכים הקיימים עוברים לרשימה החדשה, בלי לאבד אחראי.

-- AlterTable
ALTER TABLE "TalkAssignment" ADD COLUMN "interviewerIds" TEXT[];

UPDATE "TalkAssignment"
SET "interviewerIds" = CASE
  WHEN "secondInterviewerId" IS NULL OR "secondInterviewerId" = "interviewerId" THEN ARRAY["interviewerId"]
  ELSE ARRAY["interviewerId", "secondInterviewerId"]
END;

-- DropIndex
DROP INDEX "TalkAssignment_interviewerId_idx";

-- DropIndex
DROP INDEX "TalkAssignment_secondInterviewerId_idx";

ALTER TABLE "TalkAssignment" DROP COLUMN "interviewerId",
DROP COLUMN "secondInterviewerId";

-- CreateTable
CREATE TABLE "TalkClaim" (
    "id" TEXT NOT NULL,
    "roundId" TEXT NOT NULL,
    "staffDiscordId" TEXT NOT NULL,
    "by" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TalkClaim_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TalkClaim_roundId_staffDiscordId_key" ON "TalkClaim"("roundId", "staffDiscordId");

-- AddForeignKey
ALTER TABLE "TalkClaim" ADD CONSTRAINT "TalkClaim_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "TalkRound"("id") ON DELETE CASCADE ON UPDATE CASCADE;
