-- The column is when a station was first seen in its latest season: a row
-- changes only when its season does (#129). A rename, not an edit of the
-- migration before: a preview build had already applied that one.
ALTER TABLE "SeenStation" RENAME COLUMN "lastSeenAt" TO "lastSeasonAt";
