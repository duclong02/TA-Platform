# ADR-0001 Monorepo with separate backend and frontend applications

Status: **Accepted** (2026-12-11). Source: USER-ORIGINAL ("The app will separate for Backend services and frontend applications"), NFR-001, harness layout in `CLAUDE.md` / `delivery-planner.md`.

## Context
NFR-001 requires two separate applications. The harness runs the backend engineer and the frontend engineer in parallel git worktrees, joined only by `contracts/openapi.yaml` (BE-041). A test planner owns `tests/`.

## Decision
One git repository, pnpm workspaces:

```
apps/backend      NestJS service (API + parse worker entrypoints)      owner: backend-engineer
apps/frontend     Next.js static export + Cloudflare Worker (edge/)     owner: frontend-engineer
contracts/        openapi.yaml + generated TS types package              owner: delivery-planner (until freeze)
tests/e2e         Playwright cross-app tests                             owner: test-planner
tests/tools/workflow-graph   graph generator                             owner: test-planner
infra/            docker-compose, Dockerfiles, deploy scripts            owner: backend-engineer (Worker config: frontend-engineer)
```
Each app builds, tests and deploys independently. The only shared code is the generated contract types (`@tahub/contracts`).

## Consequences
- One CI pipeline with path filters; one PR can change contract + both apps only through a contract change request (CLAUDE.md rule 4).
- No shared runtime library between apps (keeps NFR-001 honest).
