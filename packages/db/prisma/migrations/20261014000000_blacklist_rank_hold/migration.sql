-- CreateTable
CREATE TABLE "Blacklist" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "discordId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "by" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "liftedAt" TIMESTAMP(3),
    "liftedBy" TEXT,
    "liftWhy" TEXT,

    CONSTRAINT "Blacklist_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RankHold" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "staffId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "by" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "liftedAt" TIMESTAMP(3),
    "liftedBy" TEXT,
    "liftWhy" TEXT,

    CONSTRAINT "RankHold_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Blacklist_number_key" ON "Blacklist"("number");

-- CreateIndex
CREATE INDEX "Blacklist_discordId_idx" ON "Blacklist"("discordId");

-- CreateIndex
CREATE UNIQUE INDEX "RankHold_number_key" ON "RankHold"("number");

-- CreateIndex
CREATE INDEX "RankHold_staffId_idx" ON "RankHold"("staffId");

-- AddForeignKey
ALTER TABLE "RankHold" ADD CONSTRAINT "RankHold_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

