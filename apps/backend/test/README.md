# Backend test seams (T-062)

All of these exist only with `ENABLE_TEST_HOOKS=true`. `src/config/config.ts` refuses every one of
them when `APP_ENV` is `staging` or `production` (TC-143), so they cannot run where real data lives.

## Test parsers: `PARSER_IMPL`

| Value             | Behaviour                                                                                                  | Used by                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `rules` (default) | the real RulesParser (T-038)                                                                               | everything                                 |
| `fixed`           | every file parses at once to one synthetic draft (`Ứng Viên Cố Định`, `fixed.parser@example.test`, 1 page) | TC-061, E2E flows that need a quick PARSED |
| `hang`            | never finishes; the 5-minute stuck rule ends the item `FAILED` / `PARSER_ERROR`                            | TC-067                                     |
| `crash`           | throws an unexpected error; retried, then `FAILED` / `PARSER_ERROR` after 3 attempts                       | TC-069                                     |

`PARSER_CRASH_TIMES=N` (with `crash`): only the first N parses of each file crash, later ones
return the fixed draft (TC-069: "two crashes, then success" is `N=2`). `0` (default) = always.

## Fault-injecting queue: `QUEUE_ADAPTER=faulty`

The in-process queue (same 3-attempt and backoff rules as Cloud Tasks, ADR-0009) with faults from
`QUEUE_FAULTS`, a comma list of:

- `redeliver=N`: every new task is delivered N extra times at once (duplicate delivery, TC-069);
- `delay=MS`: the first delivery waits MS milliseconds;
- `crash=0+1`: the deliveries with these retry counts (0 = first) are lost before reaching the
  worker, as if it crashed (the queue retries them).

Example: `QUEUE_ADAPTER=faulty QUEUE_FAULTS=redeliver=1,crash=0 PARSER_IMPL=fixed`.
Backoff is `QUEUE_MIN_BACKOFF_MS` / `QUEUE_MAX_BACKOFF_MS` (set them low in tests).

## Hooks (HTTP, never through the Worker)

- `POST /__test/clock` `{now}` | `{advanceMs}` | `{reset: true}`: the process clock (T-061).
- `GET /__test/queue`: `{kind, deliveries: [{parseItemId, retryCount, outcome}]}` of the local queue.
- `POST /__test/maintenance` `{scope}`: runs `runMaintenance` in this process (T-041).
- `GET /__test/mail/...`: the captured mail (T-016).
