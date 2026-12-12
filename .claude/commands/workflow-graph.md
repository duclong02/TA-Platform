---
description: Generate and check the workflow confirmation graph for a milestone or the release (see docs/harness/WORKFLOW-GRAPH.md).
argument-hint: <M-ID | release>
---

You are the CTO. Produce the workflow confirmation graph for **$ARGUMENTS**.

1. Make sure the test suites and the E2E suite have run on the current commit. If not, run them.
2. Run the generator command from `docs/harness/WORKFLOW-GRAPH.md` §6 with `--run $ARGUMENTS`, then re-run it and confirm the outputs are byte-identical (determinism).
3. Read `summary.json` and `deviations.md`. Apply the gate rules in §5.
4. If anything is not VERIFIED: send the step IDs to the owning agent. FAILED or DEVIATED go to Agent 5/6 according to the step's `from`/`to`; UNTESTED goes to Agent 4. Then re-run.
5. Show the user `overview.mmd` (and any non-green flow) as diagrams in your message, plus a 2–3 line summary. For `release`, fill §2 of `docs/reports/COMPLETION_REPORT.md`.
