-- Family members + medical records vault + family booking + review integrity.
-- Idempotent (IF NOT EXISTS everywhere): the API also ensures these objects at
-- runtime (ensureFamilyRecordsSchema / ensureCommentsSchema) so production
-- keeps working before this migration is applied. No existing/demo data is
-- modified or removed.

CREATE TABLE IF NOT EXISTS "family_members" (
    "id" SERIAL PRIMARY KEY,
    "user_id" INTEGER NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "name" TEXT NOT NULL,
    "relation" TEXT NOT NULL,
    "age" INTEGER,
    "date_of_birth" TIMESTAMP(3),
    "gender" TEXT,
    "blood_group" TEXT,
    "phone" TEXT,
    "allergies" TEXT,
    "conditions" TEXT,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "family_members_user_id_idx" ON "family_members"("user_id");

CREATE TABLE IF NOT EXISTS "medical_records" (
    "id" SERIAL PRIMARY KEY,
    "user_id" INTEGER NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "family_member_id" INTEGER REFERENCES "family_members"("id") ON DELETE SET NULL,
    "title" TEXT NOT NULL,
    "record_type" TEXT NOT NULL DEFAULT 'OTHER',
    "file_name" TEXT,
    "mime_type" TEXT,
    "file_size" INTEGER,
    -- Private file bytes; only served via the authenticated owner-only
    -- download endpoint, never via public static file serving.
    "file_data" BYTEA,
    "external_url" TEXT,
    "notes" TEXT,
    "record_date" TIMESTAMP(3),
    "is_shared" BOOLEAN NOT NULL DEFAULT false,
    "shared_with_doctor_id" INTEGER REFERENCES "users"("id") ON DELETE SET NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "medical_records_user_id_idx" ON "medical_records"("user_id");
CREATE INDEX IF NOT EXISTS "medical_records_family_member_id_idx" ON "medical_records"("family_member_id");
CREATE INDEX IF NOT EXISTS "medical_records_shared_with_doctor_id_idx" ON "medical_records"("shared_with_doctor_id");

-- Family booking: who the appointment is for + name snapshot.
ALTER TABLE "appointments" ADD COLUMN IF NOT EXISTS "family_member_id" INTEGER;
ALTER TABLE "appointments" ADD COLUMN IF NOT EXISTS "patient_name" TEXT;
-- Clear dangling links that may exist if the runtime ensure created the
-- column before this FK (patient_name snapshot preserves the history).
UPDATE "appointments" SET "family_member_id" = NULL
WHERE "family_member_id" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "family_members" fm WHERE fm."id" = "appointments"."family_member_id");
DO $$ BEGIN
    ALTER TABLE "appointments"
        ADD CONSTRAINT "appointments_family_member_id_fkey"
        FOREIGN KEY ("family_member_id") REFERENCES "family_members"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Reviews: a review is verified only when the reviewer actually had a
-- past/completed appointment; never default new rows to verified.
ALTER TABLE "comments" ALTER COLUMN "is_verified" SET DEFAULT false;
ALTER TABLE "comments" ADD COLUMN IF NOT EXISTS "updated_at" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX IF NOT EXISTS "comments_user_entity_idx"
    ON "comments"("user_id", "entity_type", "entity_id");
