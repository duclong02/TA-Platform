# Skill map: every skill reviewed, matched to the agents

Sources reviewed (23 Nov 2026):
- `~/workspace/skills` (Matt Pocock, "Skills For Real Engineers"): 28 skills
- `~/workspace/agent-skills` (Addy Osmani): 24 skills + 4 personas

Legend: **P** = primary for that agent, **S** = used in specific situations, — = not used.
A0 = CTO (main session), A1 = requirements, A2 = reviewer, A3 = planner, A4 = test planner, A5 = backend, A6 = frontend.

## Adopted

| Skill | Repo | A0 | A1 | A2 | A3 | A4 | A5 | A6 | Why this agent |
|---|---|---|---|---|---|---|---|---|---|
| grill-with-docs | skills | — | **P** | — | — | — | — | — | The requirement you asked for: grills against CONTEXT.md/ADRs and writes the glossary inline |
| grill-me | skills | — | S | — | — | — | — | — | Non-code branches (TA process, consent wording) |
| setup-matt-pocock-skills | skills | S (once) | — | — | — | — | — | — | Manual-only; needed before to-issues/triage/review |
| to-issues | skills | S (quiz + publish) | — | — | S (draft slices) | — | — | — | Vertical tracer-bullet slicing fits milestones. Its user quiz has to run in the main session |
| triage | skills | S | — | — | — | — | — | — | Bug/change intake → agent briefs; talks to the user |
| review (in-progress) | skills | S (G3M) | — | — | — | — | — | — | Starts parallel subagents, so main session only |
| improve-codebase-architecture | skills | S | — | — | — | — | — | — | Uses an Explore subagent, so main session only. Every 2nd milestone |
| handoff | skills | S | — | — | — | — | — | — | CTO context management between phases |
| zoom-out | skills | S | — | — | — | — | — | — | Manual-only; CTO understanding of unfamiliar code |
| git-guardrails-claude-code | skills | S (once) | — | — | — | — | — | — | One-time hook so agents can't push or destroy history |
| tdd | skills | — | — | — | — | S | **P** | **P** | Red-green-refactor; its tests/mocking references guide A4 |
| diagnose | skills | — | — | — | — | — | S | S | Hard bugs and regressions (chosen over agent-skills' debugging-and-error-recovery) |
| prototype | skills | — | — | — | — | — | S | S | Spikes to answer requirement questions (logic branch → A5, UI branch → A6) |
| setup-pre-commit | skills | — | — | — | S (plans it) | — | S | — | Husky + lint-staged, if the stack is JS/TS |
| doubt-driven-development | agent-skills | **P** | — | **P** | — | — | — | — | Adversarial verification is the CTO's and reviewer's whole job |
| context-engineering | agent-skills | S | — | — | — | — | — | — | Fix briefs/rules when output quality drops |
| code-review-and-quality | agent-skills | S | — | **P** | — | — | — | — | G3/G3M code review |
| security-and-hardening | agent-skills | — | — | **P** | — | S | **P** | — | PII, RLS, webhooks, uploads |
| source-driven-development | agent-skills | — | — | S | S | — | S | S | Zalo/hosting/LLM facts change; check official docs |
| performance-optimization | agent-skills | — | — | S | — | S | S | S | 10k → 20k talents, search latency, CWV |
| api-and-interface-design | agent-skills | — | S | — | **P** | — | **P** | — | interactions.md → openapi.yaml → handlers |
| documentation-and-adrs | agent-skills | — | S | — | **P** | — | — | — | ADRs for stack/vendor decisions |
| planning-and-task-breakdown | agent-skills | — | — | — | **P** | — | — | — | Task ordering, sizing, parallelism |
| ci-cd-and-automation | agent-skills | — | — | — | **P** | — | — | — | Pipeline and quality gates |
| git-workflow-and-versioning | agent-skills | — | — | — | S | — | S | S | Branching for parallel BE/FE worktrees |
| observability-and-instrumentation | agent-skills | — | — | — | S | — | S | — | Token refresh, webhook, import and parse monitoring |
| deprecation-and-migration | agent-skills | — | — | — | S | — | — | — | Sheet → DB go-live; free → premium move |
| shipping-and-launch | agent-skills | S (G4) | — | — | **P** | — | — | — | Release checklist and rollback |
| test-driven-development | agent-skills | — | — | — | — | **P** | — | — | Test strategy, the "prove it" standard |
| browser-testing-with-devtools | agent-skills | — | — | — | — | **P** | — | **P** | E2E design and real-browser checks |
| incremental-implementation | agent-skills | — | — | — | — | — | **P** | **P** | Small vertical steps |
| frontend-ui-engineering | agent-skills | — | — | — | — | — | — | **P** | Production-quality UI |
| code-simplification | agent-skills | — | — | — | — | — | S | S | Refactor step before DONE |
| security-auditor (persona) | agent-skills | optional agent | | | | | | | Extra fan-out reviewer at G3M/G4 |
| web-performance-auditor (persona) | agent-skills | optional agent | | | | | | | Extra fan-out reviewer at G3M/G4 |

## Not adopted, and why

| Skill | Repo | Reason |
|---|---|---|
| to-prd | skills | Agent 1's REQUIREMENTS/backend/frontend/interactions files already are the PRD; a second copy in the tracker would drift. Revisit if you move to GitHub issues |
| interview-me, idea-refine, spec-driven-development | agent-skills | Same job as grill-with-docs. Giving Agent 1 three competing interview styles would undermine the grill method you chose |
| debugging-and-error-recovery | agent-skills | Duplicates `diagnose`; one debugging loop per agent |
| using-agent-skills | agent-skills | Meta skill for discovering skills; here each agent is assigned its skills explicitly |
| code-reviewer, test-engineer (personas) | agent-skills | Covered by Agent 2 and Agent 4 |
| caveman | skills | Terse output saves tokens but makes agent reports and gate reviews harder to check |
| write-a-skill | skills | Only if you later want to write new skills for this harness |
| migrate-to-shoehorn | skills | Only relevant to existing TypeScript tests using `as`; revisit after the stack ADR |
| design-an-interface, qa, request-refactor-plan, ubiquitous-language | skills (deprecated) | Deprecated by the author; grill-with-docs and triage replace them |
| writing-beats, writing-fragments, writing-shape, edit-article, teach | skills | Article writing / teaching, not software delivery |
| obsidian-vault, scaffold-exercises | skills | Personal note and course tools |
