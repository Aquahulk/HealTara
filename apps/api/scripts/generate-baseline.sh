#!/usr/bin/env bash
# Generate prisma/baseline.sql (full current-schema DDL) for baselining a
# fresh database. See prisma/README.md for why this exists and how to use it.
set -euo pipefail
cd "$(dirname "$0")/.."
npx prisma migrate diff \
  --from-empty \
  --to-schema-datamodel prisma/schema.prisma \
  --script > prisma/baseline.sql
echo "Wrote prisma/baseline.sql ($(wc -l < prisma/baseline.sql) lines)"
