-- Rollback for 2026_12_13_1_utf8mb4.sql. Converting back to utf8mb3 fails
-- (or, outside strict mode, loses data) for any row holding a 4-byte
-- character, so restore the pre-migration dump instead once such rows exist.

ALTER DATABASE CHARACTER SET utf8mb3 COLLATE utf8mb3_general_ci;

ALTER TABLE satellite       CONVERT TO CHARACTER SET utf8mb3 COLLATE utf8mb3_general_ci;
ALTER TABLE users           CONVERT TO CHARACTER SET utf8mb3 COLLATE utf8mb3_general_ci;
ALTER TABLE gpdata_sync_run CONVERT TO CHARACTER SET utf8mb3 COLLATE utf8mb3_general_ci;
ALTER TABLE satellite_name  CONVERT TO CHARACTER SET utf8mb3 COLLATE utf8mb3_general_ci;
