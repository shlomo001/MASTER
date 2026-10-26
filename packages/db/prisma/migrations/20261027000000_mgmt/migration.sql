-- הנהלה: חברים, אזהרות ותיעוד דרגה (נפרד מהצוות)
-- CreateEnum
CREATE TYPE "MgmtStatus" AS ENUM ('ACTIVE', 'REMOVED');

-- CreateTable
CREATE TABLE "MgmtMember" (
    "id" TEXT NOT NULL,
    "discordId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "topRoleId" TEXT,
    "topRoleName" TEXT,
    "topRolePosition" INTEGER NOT NULL DEFAULT 0,
    "status" "MgmtStatus" NOT NULL DEFAULT 'ACTIVE',
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MgmtMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MgmtWarning" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "memberId" TEXT NOT NULL,
    "type" "WarningType" NOT NULL DEFAULT 'SINGLE',
    "reason" TEXT NOT NULL,
    "issuedBy" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "removedBy" TEXT,
    "removedAt" TIMESTAMP(3),
    "removeWhy" TEXT,

    CONSTRAINT "MgmtWarning_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MgmtRankHistory" (
    "id" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "fromRoleId" TEXT,
    "fromRoleName" TEXT,
    "toRoleId" TEXT,
    "toRoleName" TEXT,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MgmtRankHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MgmtMember_discordId_key" ON "MgmtMember"("discordId");

-- CreateIndex
CREATE UNIQUE INDEX "MgmtWarning_number_key" ON "MgmtWarning"("number");

-- CreateIndex
CREATE INDEX "MgmtWarning_memberId_active_idx" ON "MgmtWarning"("memberId", "active");

-- CreateIndex
CREATE INDEX "MgmtWarning_active_expiresAt_idx" ON "MgmtWarning"("active", "expiresAt");

-- CreateIndex
CREATE INDEX "MgmtRankHistory_memberId_changedAt_idx" ON "MgmtRankHistory"("memberId", "changedAt");

-- AddForeignKey
ALTER TABLE "MgmtWarning" ADD CONSTRAINT "MgmtWarning_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "MgmtMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MgmtRankHistory" ADD CONSTRAINT "MgmtRankHistory_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "MgmtMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

