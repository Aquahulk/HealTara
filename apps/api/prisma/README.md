# Database migrations — read before running migrate on a new environment

## Current state (known issue)

The historical migrations create PascalCase tables (`"User"`, `"DoctorProfile"`, …),
while `schema.prisma` now maps models to snake_case tables (`users`, `doctor_profiles`, …)
via `@@map`. No migration performs that rename: production was brought in line with
`prisma db push` plus runtime `ensure*Schema` helpers.

Consequence: `prisma migrate deploy` against a **fresh** database fails part-way
(first at `20260613_add_features`, which alters `doctor_profiles` before it exists
under that name). Production is unaffected because the API start command does not
run migrations.

Do **not** edit already-applied migration files to "fix" this: Prisma stores a
checksum per applied migration and `migrate deploy` will refuse to run if a file
changed after it was applied.

## Safe repair: baseline a fresh environment

For a brand-new database (new staging/preview), baseline it from the current schema
instead of replaying history:

```bash
cd apps/api
# 1. Generate the full current-schema DDL
./scripts/generate-baseline.sh        # writes prisma/baseline.sql

# 2. Apply it to the empty database
psql "$DATABASE_URL" -f prisma/baseline.sql

# 3. Tell Prisma every historical migration is already applied
for d in prisma/migrations/*/; do
  npx prisma migrate resolve --applied "$(basename "$d")"
done

# 4. From now on, create new migrations normally with `prisma migrate dev`
#    and deploy them with `prisma migrate deploy`.
```

For local development against a throwaway database, `npx prisma db push` remains
the quick path (it syncs the schema without migration history).

## Before enabling `migrate deploy` in production

1. Check whether production has a `_prisma_migrations` table and which rows it holds.
2. If it is empty/missing, baseline production the same way (steps 3 above only —
   the schema already exists there; do not re-apply `baseline.sql`).
3. Only then add `prisma migrate deploy` to the deploy/start command.
