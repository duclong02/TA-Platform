# TA Talent Hub

Talent acquisition system (talents, Sheet cleaning, jobs, matching, CV/photo parsing with TA approval, Zalo availability tracking), built by a Claude Code agent harness.

## Start

```bash
cd ~/workspace/ta-talent-hub
mkdir -p .claude && cp -R _install/claude/. .claude/ && rm -rf _install   # one-time: install agents + commands
git init && git add -A && git commit -m "Harness scaffold"   # worktrees for parallel build need git
claude                                                      # main session = Agent 0 (CTO), reads CLAUDE.md
> /setup-matt-pocock-skills      # once: issue tracker (Local markdown recommended), labels, domain docs
> /git-guardrails-claude-code    # once: project scope; agents can't push or destroy history
> /kickoff
```

Then answer the grilling questions one at a time. Check progress any time with `/status`.

## Layout
- `CLAUDE.md`: CTO playbook (team, rules, gates, relay, verification)
- `.claude/agents/`: Agents 1–6
- `.claude/commands/`: `/kickoff`, `/gate`, `/status`
- `.claude/skills/`: copied from `~/workspace/skills` (Matt Pocock) and `~/workspace/agent-skills` (Addy Osmani); licenses alongside
- `docs/`: requirements, reviews, plan, test plan, ADRs, harness board
- `contracts/openapi.yaml`: the BE<->FE contract (created in Phase 2)
- `apps/backend`, `apps/frontend`, `tests/e2e`
