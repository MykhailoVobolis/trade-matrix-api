CREATE TYPE "AllowedEmailAccessTermUnit" AS ENUM ('UNLIMITED', 'DAYS', 'MONTHS');

ALTER TABLE "allowed_emails"
ADD COLUMN "access_term_unit" "AllowedEmailAccessTermUnit" NOT NULL DEFAULT 'UNLIMITED',
ADD COLUMN "access_term_value" BIGINT,
ADD COLUMN "access_term_explicit" BOOLEAN NOT NULL DEFAULT FALSE,
ADD COLUMN "access_term_applied_at" TIMESTAMP(3),
ADD COLUMN "user_id" TEXT;

UPDATE "allowed_emails" AS allowed_email
SET
  "user_id" = existing_user."id",
  "access_term_applied_at" = CASE
    WHEN existing_user."emailVerified" THEN CURRENT_TIMESTAMP
    ELSE NULL
  END
FROM "User" AS existing_user
WHERE existing_user."email" = allowed_email."email";

CREATE UNIQUE INDEX "allowed_emails_user_id_key"
ON "allowed_emails"("user_id");

ALTER TABLE "allowed_emails"
ADD CONSTRAINT "allowed_emails_user_id_fkey"
FOREIGN KEY ("user_id") REFERENCES "User"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
