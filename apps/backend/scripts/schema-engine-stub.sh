#!/bin/sh
# Stand-in for Prisma's schema engine during `prisma generate` (see prisma-generate.mjs).
echo "schema engine not available here: run prisma migrate with the real engine (CI)" >&2
exit 1
