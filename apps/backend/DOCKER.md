# Backend image: build and run locally

One image, two roles (ADR-0011). `ROLE=api` serves `/api/v1` behind the edge Worker; `ROLE=worker`
serves `/internal/*` (parse jobs, maintenance) and has no authentication of its own: on Cloud Run
it is IAM-only, so never publish its port.

Docker is optional for local development; `pnpm stack:up` and `pnpm e2e` do not use this image.

## Build

From the repository root (the build context must be the root):

```bash
docker build -f apps/backend/Dockerfile -t tahub-backend:local .
```

## Run both roles with docker compose

```bash
pnpm db:up                      # postgres, minio, mailpit
DATABASE_URL_UNPOOLED=postgresql://tahub:tahub@127.0.0.1:5432/tahub \
  pnpm --filter @tahub/backend db:migrate
docker compose -f infra/docker-compose.yml --profile app up -d --build --wait api worker
curl -H 'X-Proxy-Auth: local-only-not-a-secret-aaaaaaaaaaaaaaaa' http://127.0.0.1:8080/api/v1/health
docker compose -f infra/docker-compose.yml --profile app down
```

- Secrets come from a mounted file, never from environment variables. The default is
  `infra/local-secrets.example.json` (fake local values). Use your own with
  `TAHUB_SECRETS_FILE=<absolute path>`. It must be readable by user 1000.
- To have a first Admin, add `ADMIN_BOOTSTRAP_EMAIL` to the `api` environment. Sign-in mails
  arrive in Mailpit at http://127.0.0.1:8025.
- The api and the worker share uploaded files through the `backend-storage` volume.

## Check the image (what CI runs)

```bash
export TAHUB_BACKEND_IMAGE=tahub-backend:local
apps/backend/scripts/image-check.sh tools                  # tools, as the non-root user
apps/backend/scripts/image-check.sh smoke                  # both roles start; backup + restore test run
pnpm --filter @tahub/backend prisma:generate
apps/backend/scripts/image-check.sh test                   # real-tool suites inside the image
apps/backend/scripts/image-check.sh measure /tmp/measure   # child memory table (about 6 minutes;
                                                           # needs network for the HEVC encoder)
```

`smoke` and `test` need a Postgres on `127.0.0.1:5432` (or `INT_DATABASE_ADMIN_URL`); they use
the host network, so they work on Linux.

## Ops jobs (T-070)

The same image runs `node dist/jobs/ops/main.js --mode=hourly` (job `tahub-ops`) and
`--mode=refresh` (job `tahub-ops-refresh`). The mode is part of the job definition; without a known
mode the process exits 2 and does nothing. Exit 1 = a step failed, so the next run does it again.

## Backup and restore-test jobs (T-053)

The same image runs the Cloud Run jobs `tahub-backup` (`node dist/jobs/backup/main.js`) and
`tahub-restore-test` (`node dist/jobs/restore-test/main.js`). It therefore holds PostgreSQL 17 from
Debian: the client for `pg_dump`/`pg_restore`, and the server, which the restore test starts inside
its own container (no TCP port, private socket, removed afterwards). No cluster exists in the image.
A job's file system is memory on Cloud Run, so the dump and the restored database count against its
memory limit (`infra/gcp/70-run.sh`).

## Deploying (T-010)

The cloud resources, their rights and the deploy settings come from the scripts in `infra/`, in the order of
`docs/runbooks/staging-setup.md`; `pnpm iam:check -- --env stg` verifies the rights. What they set:

- Deploy the same image tag to both services; set `ROLE=worker` on the worker (the default is `api`).
- Set `GIT_SHA` on the services (returned by `getHealth`); the image default is `dev`.
- Set `SECRETS_FILE` to the mounted secret volume. `PORT` is set by Cloud Run.
- Artifact Registry keeps the 3 most recent images:

```bash
gcloud artifacts repositories set-cleanup-policies <repository> --location=asia-southeast1 \
  --policy=infra/gcp/artifact-registry-cleanup-policy.json --no-dry-run
```
