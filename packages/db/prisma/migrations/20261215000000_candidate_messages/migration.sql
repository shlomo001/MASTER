-- הודעות למועמדים: תבניות (טקסט + תמונה), סבבי שליחה וסטטוס לכל אדם. טבלאות חדשות בלבד, כך שהגרסה הקודמת ממשיכה לעבוד.

-- CreateEnum
CREATE TYPE "CandidateMessageStatus" AS ENUM ('PENDING', 'SENT', 'BLOCKED', 'FAILED', 'SKIPPED');

-- CreateTable
CREATE TABLE "CandidateTemplate" (
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL DEFAULT '',
    "image" BYTEA,
    "imageType" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "CandidateTemplate_pkey" PRIMARY KEY ("kind")
);

-- CreateTable
CREATE TABLE "CandidateBatch" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "image" BYTEA,
    "imageType" TEXT,
    "by" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CandidateBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CandidateMessage" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "discordId" TEXT NOT NULL,
    "status" "CandidateMessageStatus" NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sendingUntil" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "CandidateMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CandidateBatch_number_key" ON "CandidateBatch"("number");

-- CreateIndex
CREATE INDEX "CandidateBatch_createdAt_idx" ON "CandidateBatch"("createdAt");

-- CreateIndex
CREATE INDEX "CandidateMessage_status_idx" ON "CandidateMessage"("status");

-- CreateIndex
CREATE UNIQUE INDEX "CandidateMessage_batchId_discordId_key" ON "CandidateMessage"("batchId", "discordId");

-- AddForeignKey
ALTER TABLE "CandidateMessage" ADD CONSTRAINT "CandidateMessage_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CandidateBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

