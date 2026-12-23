-- תורנות הנהלה שבועית: הגדרות, סבבים של 4 שבועות, שבועות ומי בתורנות בכל שבוע.
-- רק טבלאות חדשות. שום טבלה קיימת לא משתנה, כך שהגרסה הקודמת ממשיכה לעבוד.

-- CreateEnum
CREATE TYPE "DutyStatus" AS ENUM ('PENDING', 'DONE', 'MISSED');

-- CreateTable
CREATE TABLE "DutyConfig" (
    "id" TEXT NOT NULL DEFAULT 'main',
    "rolesSet" BOOLEAN NOT NULL DEFAULT false,
    "roleIds" TEXT[],
    "includeIds" TEXT[],
    "excludeIds" TEXT[],
    "reminderText" TEXT NOT NULL DEFAULT '',
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DutyConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DutyCycle" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "auto" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DutyCycle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DutyWeek" (
    "id" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "index" INTEGER NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "remindedAt" TIMESTAMP(3),

    CONSTRAINT "DutyWeek_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DutySlot" (
    "id" TEXT NOT NULL,
    "weekId" TEXT NOT NULL,
    "discordId" TEXT,
    "name" TEXT NOT NULL,
    "manual" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "status" "DutyStatus" NOT NULL DEFAULT 'PENDING',
    "note" TEXT NOT NULL DEFAULT '',
    "markedBy" TEXT,
    "markedAt" TIMESTAMP(3),

    CONSTRAINT "DutySlot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DutyCycle_number_key" ON "DutyCycle"("number");

-- CreateIndex
CREATE UNIQUE INDEX "DutyCycle_startsAt_key" ON "DutyCycle"("startsAt");

-- CreateIndex
CREATE INDEX "DutyWeek_startsAt_idx" ON "DutyWeek"("startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "DutyWeek_cycleId_index_key" ON "DutyWeek"("cycleId", "index");

-- CreateIndex
CREATE INDEX "DutySlot_discordId_idx" ON "DutySlot"("discordId");

-- CreateIndex
CREATE UNIQUE INDEX "DutySlot_weekId_discordId_key" ON "DutySlot"("weekId", "discordId");

-- AddForeignKey
ALTER TABLE "DutyWeek" ADD CONSTRAINT "DutyWeek_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "DutyCycle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DutySlot" ADD CONSTRAINT "DutySlot_weekId_fkey" FOREIGN KEY ("weekId") REFERENCES "DutyWeek"("id") ON DELETE CASCADE ON UPDATE CASCADE;

