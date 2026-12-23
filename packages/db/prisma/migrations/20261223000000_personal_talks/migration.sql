-- שיחות אישיות לצוות: סבבים, קבוצות לפי דרגות, שיוך ידני, והרשאת ניהול סבבים.
-- רק טבלאות ועמודות חדשות שאפשר להשאיר ריקות, כך שהגרסה הקודמת ממשיכה לעבוד.

-- CreateEnum
CREATE TYPE "TalkRoundMode" AS ENUM ('RANKS', 'MANUAL', 'GENERAL');

-- AlterTable
ALTER TABLE "MgmtMember" ADD COLUMN     "talksManager" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "StaffTalk" ADD COLUMN     "followUp" TEXT,
ADD COLUMN     "followUpDoneAt" TIMESTAMP(3),
ADD COLUMN     "followUpDoneBy" TEXT,
ADD COLUMN     "mgmtNotes" TEXT,
ADD COLUMN     "minChange" TEXT,
ADD COLUMN     "raised" TEXT,
ADD COLUMN     "roundId" TEXT,
ADD COLUMN     "summary" TEXT;

-- CreateTable
CREATE TABLE "TalkRound" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3),
    "dueAt" TIMESTAMP(3),
    "mode" "TalkRoundMode" NOT NULL DEFAULT 'RANKS',
    "closedAt" TIMESTAMP(3),
    "closedBy" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TalkRound_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TalkRoundGroup" (
    "id" TEXT NOT NULL,
    "roundId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "rankKeys" TEXT[],
    "interviewerIds" TEXT[],
    "room" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "TalkRoundGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TalkAssignment" (
    "id" TEXT NOT NULL,
    "roundId" TEXT NOT NULL,
    "staffDiscordId" TEXT NOT NULL,
    "interviewerId" TEXT NOT NULL,

    CONSTRAINT "TalkAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TalkRound_number_key" ON "TalkRound"("number");

-- CreateIndex
CREATE INDEX "TalkRound_closedAt_idx" ON "TalkRound"("closedAt");

-- CreateIndex
CREATE INDEX "TalkRoundGroup_roundId_idx" ON "TalkRoundGroup"("roundId");

-- CreateIndex
CREATE INDEX "TalkAssignment_interviewerId_idx" ON "TalkAssignment"("interviewerId");

-- CreateIndex
CREATE UNIQUE INDEX "TalkAssignment_roundId_staffDiscordId_key" ON "TalkAssignment"("roundId", "staffDiscordId");

-- CreateIndex
CREATE INDEX "StaffTalk_roundId_idx" ON "StaffTalk"("roundId");

-- AddForeignKey
ALTER TABLE "StaffTalk" ADD CONSTRAINT "StaffTalk_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "TalkRound"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TalkRoundGroup" ADD CONSTRAINT "TalkRoundGroup_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "TalkRound"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TalkAssignment" ADD CONSTRAINT "TalkAssignment_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "TalkRound"("id") ON DELETE CASCADE ON UPDATE CASCADE;
