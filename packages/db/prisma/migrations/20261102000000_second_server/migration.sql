-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "mirrorTries" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "mirroredAt" TIMESTAMP(3),
ADD COLUMN     "nextMirrorAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Blacklist" ADD COLUMN     "approvedBy" TEXT,
ADD COLUMN     "notes" TEXT;

-- AlterTable
ALTER TABLE "MgmtWarning" ADD COLUMN     "expiryText" TEXT;

-- AlterTable
ALTER TABLE "RankHistory" ADD COLUMN     "notes" TEXT,
ADD COLUMN     "reason" TEXT;

-- AlterTable
ALTER TABLE "Warning" ADD COLUMN     "detail" TEXT,
ADD COLUMN     "notes" TEXT;

-- CreateTable
CREATE TABLE "StaffTalk" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "discordId" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "attendees" TEXT[],
    "notes" TEXT NOT NULL,
    "by" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StaffTalk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Training" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "trainerId" TEXT NOT NULL,
    "trainees" TEXT[],
    "subject" TEXT NOT NULL,
    "notes" TEXT NOT NULL,
    "by" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Training_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AuditLog_mirroredAt_createdAt_idx" ON "AuditLog"("mirroredAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "StaffTalk_number_key" ON "StaffTalk"("number");

-- CreateIndex
CREATE INDEX "StaffTalk_discordId_idx" ON "StaffTalk"("discordId");

-- CreateIndex
CREATE INDEX "StaffTalk_createdAt_idx" ON "StaffTalk"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Training_number_key" ON "Training"("number");

-- CreateIndex
CREATE INDEX "Training_trainerId_idx" ON "Training"("trainerId");

-- CreateIndex
CREATE INDEX "Training_createdAt_idx" ON "Training"("createdAt");
