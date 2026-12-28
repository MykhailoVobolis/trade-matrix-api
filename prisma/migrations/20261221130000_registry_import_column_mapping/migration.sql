ALTER TYPE "RegistryImportStatus" ADD VALUE IF NOT EXISTS 'awaiting_mapping';

ALTER TABLE "RegistryImport"
    ADD COLUMN "failure_code" TEXT,
    ADD COLUMN "mapping_revision" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "mapping_started_at" TIMESTAMP(3),
    ADD COLUMN "mapping_expires_at" TIMESTAMP(3),
    ADD COLUMN "processing_attempt_id" TEXT,
    ADD COLUMN "source_encoding" TEXT,
    ADD COLUMN "source_headers" JSONB,
    ADD COLUMN "sheet_name" TEXT,
    ADD COLUMN "preview_rows" JSONB,
    ADD COLUMN "assignments" JSONB,
    ADD COLUMN "review_required_fields" JSONB,
    ADD COLUMN "unresolved_required_fields" JSONB,
    ADD COLUMN "review_optional_fields" JSONB,
    ADD COLUMN "unresolved_optional_fields" JSONB,
    ADD COLUMN "optional_candidate_source_column_indices" JSONB,
    ADD COLUMN "dictionary_version" TEXT;

CREATE TABLE "RegistryImportPayload" (
    "import_id" TEXT NOT NULL,
    "content" BYTEA NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RegistryImportPayload_pkey" PRIMARY KEY ("import_id"),
    CONSTRAINT "RegistryImportPayload_import_id_fkey"
        FOREIGN KEY ("import_id") REFERENCES "RegistryImport"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "RegistryImport_status_mapping_expires_at_idx"
    ON "RegistryImport"("status", "mapping_expires_at");

ALTER TABLE "RegistryRecord" ADD COLUMN "import_row_key" TEXT;
CREATE UNIQUE INDEX "RegistryRecord_importId_import_row_key_key"
    ON "RegistryRecord"("importId", "import_row_key");
