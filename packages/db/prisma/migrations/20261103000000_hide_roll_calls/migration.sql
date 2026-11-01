-- AlterTable
ALTER TABLE "StaffTalk" ADD COLUMN     "hiddenAt" TIMESTAMP(3),
ADD COLUMN     "hiddenBy" TEXT;

-- AlterTable
ALTER TABLE "Training" ADD COLUMN     "hiddenAt" TIMESTAMP(3),
ADD COLUMN     "hiddenBy" TEXT;
