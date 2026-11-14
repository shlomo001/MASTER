-- CreateEnum
CREATE TYPE "TalkNeedStatus" AS ENUM ('OPEN', 'DONE', 'CANCELLED');

-- CreateTable
CREATE TABLE "TalkNeed" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "discordId" TEXT NOT NULL,
    "weekStart" TIMESTAMP(3),
    "auto" BOOLEAN NOT NULL DEFAULT false,
    "serious" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT NOT NULL,
    "plan" TEXT NOT NULL DEFAULT '',
    "status" "TalkNeedStatus" NOT NULL DEFAULT 'OPEN',
    "outcome" TEXT,
    "doneBy" TEXT,
    "doneAt" TIMESTAMP(3),
    "doneVia" TEXT,
    "cancelledBy" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelWhy" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TalkNeed_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TalkNeed_number_key" ON "TalkNeed"("number");

-- CreateIndex
CREATE INDEX "TalkNeed_status_idx" ON "TalkNeed"("status");

-- CreateIndex
CREATE INDEX "TalkNeed_discordId_idx" ON "TalkNeed"("discordId");

-- CreateIndex
CREATE INDEX "TalkNeed_doneAt_idx" ON "TalkNeed"("doneAt");
