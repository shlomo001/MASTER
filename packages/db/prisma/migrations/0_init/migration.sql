-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Activity" AS ENUM ('ACTIVE', 'PARTIAL', 'INACTIVE');

-- CreateEnum
CREATE TYPE "StaffStatus" AS ENUM ('ACTIVE', 'ON_LEAVE', 'REMOVED');

-- CreateEnum
CREATE TYPE "WarningType" AS ENUM ('SINGLE', 'DOUBLE', 'PRE_REMOVAL');

-- CreateEnum
CREATE TYPE "LeaveRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'DENIED');

-- CreateEnum
CREATE TYPE "LeaderboardKind" AS ENUM ('REPORTS', 'TICKETS');

-- CreateEnum
CREATE TYPE "Source" AS ENUM ('DISCORD', 'WEB', 'IMPORT', 'SYSTEM');

-- CreateTable
CREATE TABLE "RankConfig" (
    "key" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "roleId" TEXT,
    "nickPrefix" TEXT NOT NULL DEFAULT '',
    "channelSuffix" TEXT NOT NULL DEFAULT '',
    "categoryId" TEXT,
    "level" INTEGER NOT NULL,
    "minDaysForPromo" INTEGER NOT NULL DEFAULT 30,
    "minReports" INTEGER NOT NULL DEFAULT 0,
    "minTickets" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "RankConfig_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "StaffMember" (
    "id" TEXT NOT NULL,
    "discordId" TEXT NOT NULL,
    "niceName" TEXT NOT NULL,
    "rankKey" TEXT NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL,
    "rankSince" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activity" "Activity" NOT NULL DEFAULT 'INACTIVE',
    "notSlot" BOOLEAN NOT NULL DEFAULT false,
    "notSlotReason" TEXT,
    "status" "StaffStatus" NOT NULL DEFAULT 'ACTIVE',
    "followsHelpers" TEXT,
    "questionsActivity" TEXT,
    "manualScore" INTEGER,
    "personalChannelId" TEXT,
    "activityPct" INTEGER,
    "activityUpdatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StaffMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Warning" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "staffId" TEXT NOT NULL,
    "type" "WarningType" NOT NULL DEFAULT 'SINGLE',
    "reason" TEXT NOT NULL,
    "issuedBy" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "removedBy" TEXT,
    "removedAt" TIMESTAMP(3),
    "removeWhy" TEXT,

    CONSTRAINT "Warning_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RankHistory" (
    "id" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "fromRank" TEXT,
    "toRank" TEXT NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "by" TEXT NOT NULL,
    "source" "Source" NOT NULL,

    CONSTRAINT "RankHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Leave" (
    "id" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "fromDate" TIMESTAMP(3) NOT NULL,
    "toDate" TIMESTAMP(3) NOT NULL,
    "reason" TEXT,
    "approvedBy" TEXT NOT NULL,
    "endedEarly" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Leave_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StaffNote" (
    "id" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "by" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StaffNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Setting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,

    CONSTRAINT "Setting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "source" "Source" NOT NULL,
    "action" TEXT NOT NULL,
    "target" TEXT,
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "postedAt" TIMESTAMP(3),
    "postTries" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationLog" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PendingAction" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PendingAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivitySnapshot" (
    "id" TEXT NOT NULL,
    "kind" "LeaderboardKind" NOT NULL,
    "sourceUpdatedAt" TIMESTAMP(3) NOT NULL,
    "messageId" TEXT NOT NULL,
    "receivedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivitySnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityEntry" (
    "id" TEXT NOT NULL,
    "snapshotId" TEXT NOT NULL,
    "discordId" TEXT NOT NULL,
    "place" INTEGER NOT NULL,
    "reports" INTEGER,
    "questions" INTEGER,
    "tickets" INTEGER,

    CONSTRAINT "ActivityEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveRequest" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "staffId" TEXT NOT NULL,
    "fromDate" TIMESTAMP(3) NOT NULL,
    "toDate" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "LeaveRequestStatus" NOT NULL DEFAULT 'PENDING',
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "denyReason" TEXT,
    "messageId" TEXT,
    "channelId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeaveRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StaffMember_discordId_key" ON "StaffMember"("discordId");

-- CreateIndex
CREATE UNIQUE INDEX "Warning_number_key" ON "Warning"("number");

-- CreateIndex
CREATE INDEX "Warning_staffId_active_idx" ON "Warning"("staffId", "active");

-- CreateIndex
CREATE INDEX "Warning_active_expiresAt_idx" ON "Warning"("active", "expiresAt");

-- CreateIndex
CREATE INDEX "RankHistory_staffId_idx" ON "RankHistory"("staffId");

-- CreateIndex
CREATE INDEX "Leave_staffId_toDate_idx" ON "Leave"("staffId", "toDate");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_postedAt_idx" ON "AuditLog"("postedAt");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationLog_key_key" ON "NotificationLog"("key");

-- CreateIndex
CREATE UNIQUE INDEX "ActivitySnapshot_messageId_key" ON "ActivitySnapshot"("messageId");

-- CreateIndex
CREATE INDEX "ActivitySnapshot_kind_sourceUpdatedAt_idx" ON "ActivitySnapshot"("kind", "sourceUpdatedAt");

-- CreateIndex
CREATE INDEX "ActivityEntry_discordId_idx" ON "ActivityEntry"("discordId");

-- CreateIndex
CREATE UNIQUE INDEX "LeaveRequest_number_key" ON "LeaveRequest"("number");

-- CreateIndex
CREATE INDEX "LeaveRequest_status_idx" ON "LeaveRequest"("status");

-- AddForeignKey
ALTER TABLE "StaffMember" ADD CONSTRAINT "StaffMember_rankKey_fkey" FOREIGN KEY ("rankKey") REFERENCES "RankConfig"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Warning" ADD CONSTRAINT "Warning_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RankHistory" ADD CONSTRAINT "RankHistory_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Leave" ADD CONSTRAINT "Leave_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffNote" ADD CONSTRAINT "StaffNote_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityEntry" ADD CONSTRAINT "ActivityEntry_snapshotId_fkey" FOREIGN KEY ("snapshotId") REFERENCES "ActivitySnapshot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

