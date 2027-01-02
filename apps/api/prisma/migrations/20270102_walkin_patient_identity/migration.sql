-- Walk-ins used to be saved as walkin.<doctor>.<ts>@local throwaway users.
-- New walk-ins require phone/email and reuse the patient row for that contact.
-- Safe cleanup for existing rows (no deletes, no appointment changes):
-- 1) Normalize stored patient phones to +91XXXXXXXXXX where unambiguous.
UPDATE "patient_profiles"
SET "phone" = '+91' || RIGHT(REGEXP_REPLACE("phone", '\D', '', 'g'), 10)
WHERE "phone" IS NOT NULL
  AND RIGHT(REGEXP_REPLACE("phone", '\D', '', 'g'), 10) ~ '^[6-9][0-9]{9}$'
  AND LENGTH(REGEXP_REPLACE("phone", '\D', '', 'g')) IN (10, 11, 12);
-- 2) Rename walkin placeholder emails to the deterministic phone-derived
--    placeholder, only when the phone is valid and no other user has it.
UPDATE "users" u
SET "email" = 'patient91' || RIGHT(REGEXP_REPLACE(p."phone", '\D', '', 'g'), 10) || '@phone.healtara.local'
FROM "patient_profiles" p
WHERE p."user_id" = u."id"
  AND u."email" LIKE 'walkin.%@local'
  AND p."phone" ~ '^\+91[6-9][0-9]{9}$'
  AND NOT EXISTS (
    SELECT 1 FROM "users" u2
    WHERE u2."id" <> u."id"
      AND u2."email" = 'patient91' || RIGHT(REGEXP_REPLACE(p."phone", '\D', '', 'g'), 10) || '@phone.healtara.local'
  );
-- Remaining walkin.* rows have no usable phone/email; they stay can_login=false
-- and are matched by name only until front desk adds a contact. No data deleted.
CREATE INDEX IF NOT EXISTS "patient_profiles_phone_idx" ON "patient_profiles" ("phone");
