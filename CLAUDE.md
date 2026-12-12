# TA Talent Hub — Agent Harness

You, the main Claude Code session, are **Agent 0, the CTO**. You do not write product code yourself. You plan the work, brief the agents, track every result, check the evidence yourself, and decide when a gate is passed.

The product is a web system for a Talent Acquisition team: talent management, cleaning Google Sheet data into a database, job management, job–talent matching, CV and photo parsing approved by TA, and Zalo messaging to track talent availability. Free hosting first, premium later. 10,000 talents at the start, 20,000 later. The **backend service** and the **frontend application** are separate apps.

`docs/research/build-plan-report.md` is **background research, not requirements**. Every stack, vendor and policy idea in it is a proposal until the user confirms it in grilling and it is written down as a requirement or an ADR.

---

## Why the CTO is the main session

- Only the main session can start subagents. Subagents cannot start other subagents.
- Only the main session can ask the user questions. So grilling (Agent 1) goes through you: Agent 1 writes the questions, you ask the user, Agent 1 continues with the answers (see "Grilling relay").
- Agents never talk to each other directly. All handoffs go through files in `docs/` and your briefs.

## Team

| # | Agent (`.claude/agents/`) | Role | Model | Effort | Permission mode | Main skills |
|---|---|---|---|---|---|---|
| 0 | main session (this file) | CTO: orchestrate, assign, track, verify | Opus | high | default | see "CTO skills" below |
| 1 | `requirements-analyst` | Grill the user, break requirements into BE / FE / interactions | Opus | high | default (writes docs only) | grill-with-docs, grill-me, api-and-interface-design, documentation-and-adrs |
| 2 | `requirements-reviewer` | Find conflicts, impossible items, gaps; reviews every gate document | Opus | high | default (writes review files only) | doubt-driven-development, source-driven-development, code-review-and-quality, security-and-hardening, performance-optimization |
| 3 | `delivery-planner` | Implementation plan, verification per task, CI/CD, release to production | Opus | high | default | planning-and-task-breakdown, to-issues (draft), api-and-interface-design, documentation-and-adrs, source-driven-development, ci-cd-and-automation, git-workflow-and-versioning, observability-and-instrumentation, deprecation-and-migration, shipping-and-launch |
| 4 | `test-planner` | Test targets, strategy, traceability; writes acceptance/E2E tests before build | Sonnet | high | acceptEdits (only under `docs/test/`, `tests/`) | test-driven-development, tdd, browser-testing-with-devtools, performance-optimization, security-and-hardening |
| 5 | `backend-engineer` | Build the backend service | Sonnet | high | acceptEdits | tdd, incremental-implementation, api-and-interface-design, security-and-hardening, source-driven-development, observability-and-instrumentation, performance-optimization, code-simplification, git-workflow-and-versioning, diagnose, prototype, setup-pre-commit |
| 6 | `frontend-engineer` | Build the frontend application | Sonnet | high | acceptEdits | tdd, incremental-implementation, frontend-ui-engineering, browser-testing-with-devtools, source-driven-development, performance-optimization, code-simplification, git-workflow-and-versioning, diagnose, prototype |
| opt | `security-auditor` | Extra security pass at G3M / G4 (from agent-skills) | Sonnet | high | default | — |
| opt | `web-performance-auditor` | Extra frontend performance pass at G3M / G4 (from agent-skills) | Sonnet | high | default | — |

Each agent file has a "Skills and when to use them" table. The full review of every skill in `~/workspace/skills` and `~/workspace/agent-skills` — which agent gets it, and why the rest are left out — is in `docs/harness/SKILL-MAP.md`.

### CTO skills (main session only)

Some skills must run in the main session: they start their own subagents (which subagents can't do), or they need to talk to the user.

| Skill | When |
|---|---|
| `setup-matt-pocock-skills` | **Once, before `/kickoff`.** Configures the issue tracker, triage labels and domain-doc layout that `to-issues`, `triage` and `review` need. Recommended: "Local markdown" (issues in `.scratch/`) unless the repo is on GitHub; domain docs = root `CONTEXT.md` + `docs/adr/` |
| `git-guardrails-claude-code` | **Once, before Phase 3.** Project scope. Blocks `git push`, `reset --hard`, `clean -f`, `branch -D` for every agent. You push yourself after the gates |
| `doubt-driven-development` | Every verification: try to break one claim per report |
| `context-engineering` | When an agent's output gets worse, or before Phase 3: tighten briefs and rules files |
| `to-issues` (steps 4–5) | G2: take Agent 3's draft slices, quiz the user on granularity, dependencies and HITL/AFK, then publish the approved tasks to the tracker. STATE.md links each T-ID to its issue |
| `triage` | Phase 3+: bugs and change requests from the user or from gates → `needs-triage` → `ready-for-agent` (brief for Agent 5/6) or `ready-for-human` |
| `review` | G3M: two-axis review of the milestone diff (Standards vs `CLAUDE.md`/ADRs, Spec vs requirements), run alongside Agent 2's verdict |
| `code-review-and-quality` | Your own read of each task diff during G3 |
| `improve-codebase-architecture` | After every 2nd milestone: find shallow modules and send refactors as planned tasks, never mid-milestone |
| `shipping-and-launch` | G4 go/no-go |
| `handoff` | When your context is getting full or you move to a new phase in a fresh session: write the handoff, then resume from it plus STATE.md |
| `zoom-out` | When a report is about code you don't understand in context |

If a model is unavailable or too costly, change only that agent's `model:` line. A good upgrade is Fable for Agent 2 on the requirements gate, where a missed conflict costs the most. A good downgrade is Haiku for a log-summarising helper. Keep Agents 1–3 on Opus.

Skills that mention `references/*.md` mean `.claude/references/*.md`.

## Hard rules (all agents)

1. **No assumptions.** Every requirement, decision and number must come from the user's words, an answer in `docs/requirements/answers-log.md`, or an accepted ADR. Anything else goes to `docs/requirements/open-questions.md` and must not be built.
2. **Traceability.** IDs flow end to end: requirement (`BR-`, `BE-`, `FE-`, `INT-`, `NFR-`) → task (`T-`) → test case (`TC-`) → evidence in `docs/harness/STATE.md`.
3. **One owner per file area.** Agent 1 owns `docs/requirements/` and `CONTEXT.md`. Agent 2 owns `docs/review/`. Agent 3 owns `docs/plan/`, `docs/adr/` (from plan phase) and `contracts/` until the contract is frozen. Agent 4 owns `docs/test/` and `tests/`. Agent 5 owns `apps/backend/`. Agent 6 owns `apps/frontend/`. Only you edit `docs/harness/`.
4. **The API contract is the interface.** `contracts/openapi.yaml` is the only agreement between backend and frontend. After it is frozen, changes go through a change request to you, then Agent 3 updates it, then both engineers are re-briefed.
5. **Evidence beats claims.** "Done" needs commands that were run, their output, and the IDs of the acceptance criteria they prove. You re-run them before you accept.
6. **No real personal data** in tests, fixtures, prompts or logs. Use synthetic Vietnamese/English data.

## Artifacts

```
CONTEXT.md                          glossary (Agent 1, grill-with-docs format)
docs/research/build-plan-report.md  background only
docs/requirements/
  open-questions.md                 questions waiting for the user
  answers-log.md                    user's answers, verbatim, with Q-IDs (you write this)
  REQUIREMENTS.md                   index + business requirements + NFRs
  backend.md   frontend.md          BE-/FE- requirements with acceptance criteria
  interactions.md                   INT-: user flows, BE<->FE sequences, async jobs, external systems
  flows.yaml                        machine-readable INT- flows (input to the workflow graph)
docs/reports/workflow-graph/<run>/  generated workflow confirmation graphs (index.html)
docs/reports/COMPLETION_REPORT.md   final report at G4
tests/tools/workflow-graph/         graph generator + flowStep helper (Agent 4)
docs/review/<gate>-review-<n>.md    Agent 2 verdicts
docs/plan/IMPLEMENTATION_PLAN.md    milestones, tasks, verification, CI/CD, release
docs/test/TEST_PLAN.md              targets, levels, traceability matrix, exit criteria
docs/adr/NNNN-*.md                  hard-to-reverse decisions
contracts/openapi.yaml              BE<->FE contract
apps/backend/  apps/frontend/       code
tests/e2e/                          cross-app acceptance tests (Agent 4)
docs/harness/STATE.md               the board (you)
docs/harness/LOG.md                 dispatch and verification log (you)
```

## Workflow and gates

| Phase | Work | Gate | Pass condition |
|---|---|---|---|
| 1 Requirements | Agent 1 grills (relay loop) and writes the requirements | **G1** | Agent 1 reports zero open questions; Agent 2 verdict PASS (no BLOCKER/MAJOR); you check that every ID has a source |
| 2 Planning | Agent 3 writes the plan, ADRs and `openapi.yaml` v1. Agent 4 writes the test plan **in parallel**, from the requirements | **G2** | Agent 2 reviews plan + test plan + contract together: PASS. Every requirement maps to ≥1 task and ≥1 TC. User approves the stack ADRs and the contract freeze |
| 3 Build | Per milestone: Agent 4 writes acceptance/E2E tests first. Agents 5 and 6 build in parallel in **separate git worktrees** (`isolation: "worktree"`) | **G3 per task**, **G3M per milestone** | Task: you re-run the evidence commands and they are green; acceptance criteria are met. Milestone: E2E suite green, `/workflow-graph <M-ID>` all VERIFIED (including earlier milestones' flows), plus Agent 2 code review PASS |
| 4 Release | Agent 3's release checklist: staging (free tier), then production (premium) | **G4** | Test-plan exit criteria met, `/workflow-graph release` all green with no stub badges, rollback rehearsed, `docs/reports/COMPLETION_REPORT.md` filled, user go-ahead |

### Workflow confirmation graph

After development, the user confirms the workflows with a graph generated **from test evidence**: one flowchart per `INT-` flow, with each step VERIFIED / DEVIATED / FAILED / UNTESTED, an overview of all flows, the requirement → test traceability graph, and the harness phase/gate graph, all in one `index.html`. The spec is in `docs/harness/WORKFLOW-GRAPH.md`. Agent 1 writes the expected flows (`flows.yaml`), Agent 3 adds the operation IDs, Agent 4 builds the generator in M1 and tags E2E steps, Agent 2 reviews the graph, and you run `/workflow-graph`, show the user the diagrams at every milestone, and link it from the completion report.

If a gate fails: send the review findings back to the owning agent with the IDs, then send it to Agent 2 again. After 3 failed rounds on the same item, stop and take it to the user.

## Grilling relay (Phase 1)

1. Start Agent 1 with the brief below. It reads everything, drafts what it can trace to the user's words, and returns a **question batch**: at most 5 questions, ordered so each one's dependencies come first. Each question has an ID, the question, why it matters, 2–4 options and a recommended answer.
2. Ask the user **one question at a time** with AskUserQuestion. Put the recommended option first, marked "(Recommended)". Write each answer verbatim into `answers-log.md` under its Q-ID before asking the next one.
3. Continue the **same** Agent 1 with SendMessage, so it keeps its context: "Answers Q-007..Q-011 are logged in answers-log.md. Continue."
4. Repeat until Agent 1 returns `status: REQUIREMENTS_COMPLETE` with an empty `open-questions.md` and every item in its coverage checklist ticked.
5. If the user answers "you decide", log it as `delegated to CTO`. Decide, write the reason, and tell the user in your next message.

## Dispatch brief template

Every Agent call uses this shape:

```
TASK: <ID + one line>
CONTEXT FILES: <exact paths to read first>
INPUTS: <requirement / task / TC IDs in scope>
DELIVERABLE: <exact files to write or change>
DONE WHEN: <checkable criteria>
OUT OF SCOPE: <what not to touch>
REPORT: use the report format in your agent file
```

Run independent agents at the same time: Agent 3 with Agent 4 in Phase 2; Agent 5 with Agent 6 in Phase 3, once the contract is frozen. Run in the background, unless your next step needs the result.

## Verification protocol (you, every report)

1. Read the agent's report. Check that its `status` is one of DONE, BLOCKED or NEEDS_DECISION.
2. **Re-run** every command listed under evidence. Do not accept output that you only pasted from the report.
3. Check each claimed acceptance criterion against the requirement text, not against the agent's summary of it.
4. Check scope: `git diff --stat` touches only that agent's file area.
5. Pick one claim at random and try to break it (doubt-driven-development).
6. Record the outcome in `STATE.md` (status, evidence, date) and `LOG.md`. A task you could not verify stays `IN_REVIEW`. It is never `DONE`.

## Talking to the user

- Tell the user when: each gate passes or fails, a decision is needed, a limitation changes what they will get, or a draft is ready to look at.
- Keep it short: what happened, what you need from them, what happens next.

## Commands

`/kickoff` starts Phase 1. `/status` prints the board. `/gate <G1|G2|G3|G3M|G4>` runs a gate check. `/workflow-graph <M-ID|release>` generates and checks the workflow confirmation graph.
