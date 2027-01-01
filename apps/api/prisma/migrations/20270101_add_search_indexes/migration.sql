CREATE INDEX IF NOT EXISTS "doctor_profiles_specialization_city_idx" ON "doctor_profiles" ("specialization", "city");
CREATE INDEX IF NOT EXISTS "doctor_profiles_city_state_idx" ON "doctor_profiles" ("city", "state");
CREATE INDEX IF NOT EXISTS "doctor_profiles_verification_specialization_idx" ON "doctor_profiles" ("verification_status", "specialization");
CREATE INDEX IF NOT EXISTS "hospitals_city_state_idx" ON "hospitals" ("city", "state");
CREATE INDEX IF NOT EXISTS "hospitals_name_idx" ON "hospitals" ("name");
