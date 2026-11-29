-- CreateTable
CREATE TABLE "SeenStation" (
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "firstSeason" TEXT NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL,
    "lastSeason" TEXT NOT NULL,
    "lastSeasonAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SeenStation_pkey" PRIMARY KEY ("slug")
);
