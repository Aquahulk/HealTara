-- Cleanup: Remove DoctorEngagement model and unused columns
-- Migration Date: 2026-11-23

-- Step 1: Drop doctor_engagements table (45 rows - analytics data, can be safely dropped)
DROP TABLE IF EXISTS "doctor_engagements";

-- Step 2: Drop unused columns from comments table
ALTER TABLE "comments" DROP COLUMN IF EXISTS "deleted_at";
ALTER TABLE "comments" DROP COLUMN IF EXISTS "deleted_by";

-- Step 3: Drop unused columns from users table (after backing up data to staff_assignments)
-- Note: managed_doctor_profile_id and managed_hospital_id have been migrated to staff_assignments
ALTER TABLE "users" DROP COLUMN IF EXISTS "managed_doctor_profile_id";
ALTER TABLE "users" DROP COLUMN IF EXISTS "managed_hospital_id";

-- Step 4: Add missing indexes for performance
CREATE INDEX IF NOT EXISTS "users_role_status_idx" ON "users"("role", "status");
CREATE INDEX IF NOT EXISTS "hospitals_verification_status_status_idx" ON "hospitals"("verification_status", "status");
CREATE INDEX IF NOT EXISTS "comments_entity_type_entity_id_is_active_idx" ON "comments"("entity_type", "entity_id", "is_active");
