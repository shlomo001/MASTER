-- היסטוריית פעילות שבועית לכל חבר צוות
-- CreateTable
CREATE TABLE "ActivityWeek" (
    "id" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "weekStart" TIMESTAMP(3) NOT NULL,
    "rankKey" TEXT NOT NULL,
    "status" "Activity" NOT NULL,
    "pct" INTEGER,
    "onLeave" BOOLEAN NOT NULL DEFAULT false,
    "reports" INTEGER NOT NULL DEFAULT 0,
    "questions" INTEGER NOT NULL DEFAULT 0,
    "tickets" INTEGER NOT NULL DEFAULT 0,
    "minReports" INTEGER NOT NULL DEFAULT 0,
    "minTickets" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityWeek_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ActivityWeek_weekStart_idx" ON "ActivityWeek"("weekStart");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityWeek_staffId_weekStart_key" ON "ActivityWeek"("staffId", "weekStart");

-- AddForeignKey
ALTER TABLE "ActivityWeek" ADD CONSTRAINT "ActivityWeek_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;
