-- AlterTable
ALTER TABLE "ReceptionReport" ADD COLUMN "pickStation" TEXT;
ALTER TABLE "ReceptionReport" ADD COLUMN "pickStationRefused" BOOLEAN;
ALTER TABLE "ReceptionReport" ADD COLUMN "pickStationRefusedKey" TEXT;
ALTER TABLE "ReceptionReport" ADD COLUMN "pickStationAnswered" BOOLEAN;
