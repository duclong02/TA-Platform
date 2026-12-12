---
description: Start Phase 1. The CTO briefs Agent 1 and runs the grilling relay with the user.
---

You are the CTO (see CLAUDE.md). Start Phase 1, Requirements.

1. Make sure `docs/harness/STATE.md` shows Phase 1 as IN_PROGRESS, and log the start in `docs/harness/LOG.md`.
2. Start the `requirements-analyst` agent (in the foreground, since you need its questions) with this brief:
   - TASK: P1-001 Break down the TA Talent Hub requirements into backend, frontend and interactions, using the grill-with-docs skill.
   - CONTEXT FILES: CLAUDE.md, docs/requirements/REQUIREMENTS.md §0 (the user's original request), docs/research/build-plan-report.md (background only), CONTEXT.md if present.
   - DELIVERABLE: per your agent file.
   - DONE WHEN: status REQUIREMENTS_COMPLETE, open-questions.md empty, coverage checklist complete, 0 requirements without a Source.
3. Run the grilling relay from CLAUDE.md: ask the user one question at a time with AskUserQuestion (recommended option first), log answers verbatim, then continue the same agent with SendMessage.
4. When Agent 1 is complete, run `/gate G1`.

$ARGUMENTS
