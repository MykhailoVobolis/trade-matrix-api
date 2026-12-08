CREATE TYPE "RegistrationMode" AS ENUM ('RESTRICTED', 'OPEN');

CREATE TABLE "registration_policies" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "mode" "RegistrationMode" NOT NULL DEFAULT 'RESTRICTED',
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "registration_policies_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "allowed_emails" (
  "id" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "allowed_emails_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "allowed_emails_email_key" ON "allowed_emails"("email");

INSERT INTO "registration_policies" ("id", "mode")
VALUES ('default', 'RESTRICTED');

INSERT INTO "allowed_emails" ("id", "email", "created_at")
SELECT 'migrated-' || md5("email"), lower(trim("email")), CURRENT_TIMESTAMP
FROM "User"
WHERE "emailVerified" = TRUE
ON CONFLICT ("email") DO NOTHING;
