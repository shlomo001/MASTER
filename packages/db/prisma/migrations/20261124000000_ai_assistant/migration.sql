-- עוזר ה-AI: מי שואל עכשיו (לסינון התצוגות) וכמה עלתה כל שאלה.
-- התצוגות עצמן ומשתמש המסד ng_ai נוצרים מחדש בכל עדכון מבנה, ב-prisma/ai/views.sql (ראו packages/db/src/migrate.ts)

-- CreateTable
CREATE TABLE "AiViewer" (
    "pid" INTEGER NOT NULL,
    "discordId" TEXT NOT NULL,
    "allStaff" BOOLEAN NOT NULL DEFAULT false,
    "belowLevel" INTEGER NOT NULL DEFAULT 0,
    "mgmt" BOOLEAN NOT NULL DEFAULT false,
    "mgmtBelowPos" INTEGER NOT NULL DEFAULT 0,
    "talks" BOOLEAN NOT NULL DEFAULT false,
    "talkNeeds" BOOLEAN NOT NULL DEFAULT false,
    "blacklist" BOOLEAN NOT NULL DEFAULT false,
    "auditLog" BOOLEAN NOT NULL DEFAULT false,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiViewer_pkey" PRIMARY KEY ("pid")
);

-- CreateTable
CREATE TABLE "AiUsage" (
    "id" TEXT NOT NULL,
    "discordId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "model" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheReadTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheWriteTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "queries" INTEGER NOT NULL DEFAULT 0,
    "ok" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "AiUsage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiUsage_createdAt_idx" ON "AiUsage"("createdAt");

-- CreateIndex
CREATE INDEX "AiUsage_discordId_createdAt_idx" ON "AiUsage"("discordId", "createdAt");
