-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "nextPostAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "PendingAction" ADD COLUMN     "lockedUntil" TIMESTAMP(3),
ADD COLUMN     "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "ActivityEntry_snapshotId_idx" ON "ActivityEntry"("snapshotId");

-- CreateIndex
CREATE INDEX "AuditLog_target_idx" ON "AuditLog"("target");

-- CreateIndex
CREATE INDEX "AuditLog_actor_idx" ON "AuditLog"("actor");

-- CreateIndex
CREATE INDEX "PendingAction_done_nextAttemptAt_idx" ON "PendingAction"("done", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "StaffNote_staffId_idx" ON "StaffNote"("staffId");

