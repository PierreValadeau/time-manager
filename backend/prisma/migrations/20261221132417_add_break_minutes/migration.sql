-- AlterTable
ALTER TABLE "clocks" ADD COLUMN     "break_minutes" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "teams" ADD COLUMN     "break_minutes" INTEGER;

-- Not expressible in the Prisma schema
ALTER TABLE "teams"
  ADD CONSTRAINT "teams_break_minutes_range"
  CHECK ("break_minutes" BETWEEN 1 AND 240);

ALTER TABLE "clocks"
  ADD CONSTRAINT "clocks_break_minutes_not_negative"
  CHECK ("break_minutes" >= 0);
