# Workflow confirmation graph: spec

**Purpose.** When development is done (and at every milestone), confirm with a picture that every workflow the user asked for works **as built**. The graph is **generated from test evidence**, never drawn by hand: a step is green only because a passing test proved it.

Owner of the generator: Agent 4 (`test-planner`). Expected flows: Agent 1 (steps) and Agent 3 (API operation IDs). Reviewed by: Agent 2. Signed off by: Agent 0 (CTO) in the completion report.

## 1. Inputs

| Input | Path | Written by |
|---|---|---|
| Expected flows (machine-readable twin of `interactions.md`) | `docs/requirements/flows.yaml` | Agent 1 (steps), Agent 3 (fills `operationId` once the contract is drafted) |
| API contract | `contracts/openapi.yaml` | Agent 3 |
| Traceability matrix | `docs/test/TEST_PLAN.md` (TC → requirement) | Agent 4 |
| Test results | JUnit XML from backend/frontend suites, Playwright JSON report from `tests/e2e` | CI / local runs |
| Flow traces | `test-results/flow-trace/*.json`, one per E2E run, emitted by the step-tagging helper (§3) | E2E tests |
| Harness progress | `docs/harness/STATE.md` (gates, verdicts, dates) | CTO |

### `flows.yaml` format

```yaml
flows:
  - id: INT-004
    name: CV photo → parsed talent → TA approval
    requirements: [BR-005, BE-031, FE-022]
    steps:
      - id: INT-004.1
        actor: TA
        action: Take photo of CV on phone
        from: FE
        to: FE
      - id: INT-004.2
        action: Request upload URL
        from: FE
        to: BE
        operationId: createCvUpload      # filled by Agent 3 from openapi.yaml
      - id: INT-004.3
        action: Parse CV (async job)
        from: BE
        to: LLM
        external: true                   # proven by an integration TC with a stub
      - id: INT-004.4
        action: Poll parse job status
        from: FE
        to: BE
        operationId: getCvParseJob
      - id: INT-004.5
        actor: TA
        action: Review fields and approve
        from: FE
        to: BE
        operationId: approveCvParse
    branches:                            # error / alternative paths also get proven
      - from: INT-004.5
        to: INT-004.5r
        label: TA rejects
```

Optional step fields:
- `extraOperationIds: [opA, opB]`: further operations the step must call. All listed operations, plus `operationId`, are expected in that step's trace.
- `repeat: true`: the step may run several times in a row (e.g. polling). Repeated identical calls are not counted as extra calls.
- `branch: true`: the step only happens on an alternative path.
- `ambient: true`: the step's operations may appear inside any other step's trace (e.g. session restore, loading value lists) and are not counted as extra calls there.

Step keys outside `id, actor, action, from, to, operationId, extraOperationIds, external, branch, repeat, ambient` are an error. Quote any `action` that contains a comma.

Agent 1 writes only what is in `interactions.md`. No step may exist in one file and not the other.

## 2. Outputs

Write to `docs/reports/workflow-graph/<M-ID | release>/`:

| File | What it shows |
|---|---|
| `harness.mmd` | Phases → gates G1…G4, each with verdict, round count and date (from STATE.md) |
| `flows/<INT-ID>.mmd` | One flowchart per flow. Each step is a node, coloured by status (§4). Edges follow the expected order; branches are dashed |
| `overview.mmd` | All flows as one node each, coloured by their worst step. This is the "is everything done?" picture |
| `traceability.mmd` | Requirement → task → TC → result, grouped by milestone. Requirements with no passing TC are red |
| `deviations.md` | For each flow: expected `operationId` order vs the calls observed in the trace, plus missing, extra and out-of-order calls |
| `summary.json` | Counts per status, per flow and per requirement (for CI and the gate check) |
| `index.html` | One self-contained page that renders every `.mmd` file (Mermaid) with the legend and the summary table. This is what the user looks at |

## 3. How a step gets proven

- **UI and API steps:** E2E tests tag each step with a helper, e.g. `await flowStep('INT-004.2', async () => { … })`. While a step runs, the helper records every backend request the page makes, mapping method + path to an `operationId` through `openapi.yaml`, and writes `{flow, step, status, operations[], test, durationMs}` to the trace file.
- **Backend-only and external steps** (LLM, Zalo, Google Sheets): proven by integration TCs that list the step ID in their `Covers:` field. The generator reads them from the JUnit results and the traceability matrix.
- **Human-only steps** (e.g. "TA reviews fields"): proven by the E2E test that performs the UI action.

## 4. Status rules and colours

| Status | Colour | Rule |
|---|---|---|
| VERIFIED | green `#2e7d32` | ≥1 linked TC passed in this run, and the observed operations match the expected `operationId` |
| DEVIATED | amber `#ef6c00` | Tests passed, but the observed calls differ from the expected ones (missing, extra or wrong order) |
| FAILED | red `#c62828` | A linked TC failed or errored |
| UNTESTED | grey `#757575` | No TC is linked, or no linked TC ran |

A flow's colour is its worst step's colour. External steps proven only with stubs show a "stub" badge; the pre-release smoke tests against real sandboxes (TEST_PLAN) remove the badge.

## 5. Gate rules

- **G3M (milestone):** every flow in the milestone is fully VERIFIED, with zero DEVIATED. Flows from earlier milestones are still VERIFIED (regression).
- **G4 (release):** `overview.mmd` is all green, no step carries a stub badge, `traceability.mmd` has no red requirement, and the CTO links `index.html` from the completion report.

## 6. Generator requirements

- One command, e.g. `<package-manager> run workflow-graph -- --run <M-ID|release>`, in `tests/tools/workflow-graph/`. Language and package manager follow the stack ADR.
- Deterministic and offline. The same inputs give byte-identical outputs. It only reads files.
- Has its own unit tests, with fixture inputs covering every status, a deviation, a branch and an untested requirement.
- Fails with a non-zero exit code if `flows.yaml` and `interactions.md` disagree, a step ID is duplicated, or an `operationId` is not in `openapi.yaml`.
- Runs in CI after E2E. Graphs are uploaded as a CI artifact, and committed at each G3M and at G4.

**Cached ambient operations (CTO decision #26).** An operation of an `ambient: true` step that the frontend caches once per app session may be missing from a later step that requires it (as `operationId` or in `extraOperationIds`). It counts as satisfied there only if the same test already observed it in an earlier step window; `deviations.md` lists it under "ambient (cached earlier in the same test)". If that test never observed it before the step, it is still `missing`. Non-ambient operations are always required in their own window.

**Gate scope of branch edges (CTO decision #29).** A run's gate checks a step only when the step's slice is in scope; steps of later slices never block it, whatever their status. A branch edge is in scope only when both its `from` and its `to` step are in scope (the later of the two slices decides; the `to` step may be in another flow, e.g. `INT-006.5p → INT-007.1` belongs to M1.4).
