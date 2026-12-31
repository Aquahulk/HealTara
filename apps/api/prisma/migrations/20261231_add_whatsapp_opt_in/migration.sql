ALTER TABLE "patient_profiles" ADD COLUMN IF NOT EXISTS "whatsapp_opt_in" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "patient_profiles" ADD COLUMN IF NOT EXISTS "whatsapp_opt_in_at" TIMESTAMP(3);
