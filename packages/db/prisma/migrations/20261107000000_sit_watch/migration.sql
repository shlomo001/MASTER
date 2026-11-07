-- CreateTable
CREATE TABLE "SitWatch" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "takerId" TEXT NOT NULL,
    "takerRank" TEXT NOT NULL,
    "helperId" TEXT NOT NULL,
    "helperRank" TEXT NOT NULL,
    "sits" INTEGER NOT NULL,
    "opinion" TEXT NOT NULL,
    "weekStart" TIMESTAMP(3) NOT NULL,
    "messageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "hiddenAt" TIMESTAMP(3),
    "hiddenBy" TEXT,

    CONSTRAINT "SitWatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SitWatch_number_key" ON "SitWatch"("number");

-- CreateIndex
CREATE INDEX "SitWatch_weekStart_idx" ON "SitWatch"("weekStart");

-- CreateIndex
CREATE INDEX "SitWatch_takerId_idx" ON "SitWatch"("takerId");

-- CreateIndex
CREATE INDEX "SitWatch_helperId_idx" ON "SitWatch"("helperId");

