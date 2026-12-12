---
description: Run a gate check (G1, G2, G3, G3M or G4) as defined in CLAUDE.md.
argument-hint: <G1|G2|G3|G3M|G4> [task or milestone id]
---

You are the CTO. Run gate **$ARGUMENTS** as defined in the "Workflow and gates" table in CLAUDE.md.

- G1: start `requirements-reviewer` on docs/requirements/* + CONTEXT.md + answers-log.md. Check yourself that every requirement has a Source.
- G2: start `requirements-reviewer` on the plan, test plan, ADRs and openapi.yaml together. Then build the coverage table yourself: requirement → task → TC. Ask the user to approve any Proposed ADRs, proposed test targets and the contract freeze. When they approve, set `info.version: 1.0.0` and record the freeze in STATE.md.
- G3 <T-ID>: follow the Verification protocol in CLAUDE.md for that task's report.
- G3M <M-ID>: run the full E2E suite, run `/workflow-graph <M-ID>`, then start `requirements-reviewer` for a code review of the milestone diff and the graph.
- G4: check the test-plan exit criteria, run `/workflow-graph release`, check that the rollback rehearsal has been done, fill `docs/reports/COMPLETION_REPORT.md`, then ask the user for the go-ahead.

On pass: update STATE.md, tell the user in 2–3 lines, and start the next phase or milestone.
On fail: send the findings by ID to the owning agent, then re-run this gate. After 3 failed rounds on the same item, take it to the user.
