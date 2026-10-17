-- CreateTable
CREATE TABLE "ReportArchive" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notice" JSONB NOT NULL,
    "stats" JSONB NOT NULL,
    "sentBy" TEXT NOT NULL,

    CONSTRAINT "ReportArchive_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReportArchive_createdAt_idx" ON "ReportArchive"("createdAt");
