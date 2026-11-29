-- CreateTable
CREATE TABLE "EibiCopy" (
    "id" TEXT NOT NULL,
    "season" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "trackedSince" TIMESTAMP(3) NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL,
    "copy" JSONB NOT NULL,
    "heldHash" TEXT,
    "heldSince" TIMESTAMP(3),

    CONSTRAINT "EibiCopy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EibiChange" (
    "id" SERIAL NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "season" TEXT NOT NULL,
    "refreshHash" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "slug" TEXT,
    "name" TEXT,
    "detail" JSONB NOT NULL,

    CONSTRAINT "EibiChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EibiChange_at_idx" ON "EibiChange"("at");

-- CreateIndex
CREATE INDEX "EibiChange_slug_at_idx" ON "EibiChange"("slug", "at");

-- CreateIndex
CREATE INDEX "EibiChange_kind_at_idx" ON "EibiChange"("kind", "at");
