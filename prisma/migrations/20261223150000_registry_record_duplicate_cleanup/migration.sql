-- Keep every matching row from the earliest completed import in each
-- user/fingerprint group. Rows from later imports are removed as duplicates.
-- Queued and processing imports are reconciled when they finalize.
WITH import_groups AS MATERIALIZED (
    SELECT DISTINCT ON (
        record."userId",
        record."operation_fingerprint",
        record."importId"
    )
        record."userId",
        record."operation_fingerprint",
        record."importId",
        record."created_at" AS first_record_created_at,
        record."id" AS first_record_id
    FROM "RegistryRecord" AS record
    INNER JOIN "RegistryImport" AS registry_import
        ON registry_import."id" = record."importId"
    WHERE registry_import."status"::text = 'completed'
    ORDER BY
        record."userId",
        record."operation_fingerprint",
        record."importId",
        record."created_at" ASC,
        record."id" ASC
), ranked_imports AS MATERIALIZED (
    SELECT
        import_groups."userId",
        import_groups."operation_fingerprint",
        import_groups."importId",
        ROW_NUMBER() OVER (
            PARTITION BY import_groups."userId", import_groups."operation_fingerprint"
            ORDER BY
                import_groups.first_record_created_at ASC,
                import_groups.first_record_id ASC,
                import_groups."importId" ASC
        ) AS import_rank
    FROM import_groups
), deleted AS (
    DELETE FROM "RegistryRecord" AS record
    USING ranked_imports
    WHERE ranked_imports.import_rank > 1
      AND record."userId" = ranked_imports."userId"
      AND record."operation_fingerprint" = ranked_imports."operation_fingerprint"
      AND record."importId" = ranked_imports."importId"
    RETURNING record."id"
)
UPDATE "RegistryRecord" AS record
SET "is_canonical" = TRUE
FROM ranked_imports
WHERE ranked_imports.import_rank = 1
  AND record."userId" = ranked_imports."userId"
  AND record."operation_fingerprint" = ranked_imports."operation_fingerprint"
  AND record."importId" = ranked_imports."importId";
