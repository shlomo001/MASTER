-- AlterTable
ALTER TABLE "Blacklist" ADD COLUMN     "lockedAt" TIMESTAMP(3),
ADD COLUMN     "lockedBy" TEXT,
ADD COLUMN     "lockedRoleId" TEXT;

-- AlterTable
ALTER TABLE "RankHold" ADD COLUMN     "lockedAt" TIMESTAMP(3),
ADD COLUMN     "lockedBy" TEXT,
ADD COLUMN     "lockedRoleId" TEXT;
