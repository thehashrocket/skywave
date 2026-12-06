-- CreateTable
CREATE TABLE "ListenTally" (
    "day" TEXT NOT NULL,
    "txKind" TEXT NOT NULL,
    "txName" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "band" INTEGER NOT NULL,
    "n" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ListenTally_pkey" PRIMARY KEY ("day","txKind","txName","country","band")
);
