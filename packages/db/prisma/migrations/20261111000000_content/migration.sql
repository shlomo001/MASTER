-- CreateTable
CREATE TABLE "GameCommand" (
    "id" TEXT NOT NULL,
    "section" TEXT NOT NULL,
    "rankKey" TEXT,
    "group" TEXT NOT NULL DEFAULT '',
    "cmd" TEXT NOT NULL,
    "alt" TEXT,
    "description" TEXT NOT NULL,
    "note" TEXT,
    "limits" JSONB,
    "options" JSONB,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT NOT NULL,
    "hiddenAt" TIMESTAMP(3),
    "hiddenBy" TEXT,

    CONSTRAINT "GameCommand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommandParam" (
    "name" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "short" TEXT,
    "placeholder" TEXT,
    "ltr" BOOLEAN NOT NULL DEFAULT false,
    "num" BOOLEAN NOT NULL DEFAULT false,
    "options" TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT NOT NULL,

    CONSTRAINT "CommandParam_pkey" PRIMARY KEY ("name")
);

-- CreateTable
CREATE TABLE "TrainingGuide" (
    "rankKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "about" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT NOT NULL,

    CONSTRAINT "TrainingGuide_pkey" PRIMARY KEY ("rankKey")
);

-- CreateTable
CREATE TABLE "TrainingChapter" (
    "id" TEXT NOT NULL,
    "rankKey" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "number" INTEGER,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT NOT NULL,
    "hiddenAt" TIMESTAMP(3),
    "hiddenBy" TEXT,

    CONSTRAINT "TrainingChapter_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GameCommand_section_position_idx" ON "GameCommand"("section", "position");

-- CreateIndex
CREATE INDEX "TrainingChapter_rankKey_position_idx" ON "TrainingChapter"("rankKey", "position");

