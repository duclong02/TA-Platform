# Test plan (fixture)

### 5.2 Exit per sub-milestone (G3M)

| Slice | Content (requirements) | Test cases |
|---|---|---|
| **M1.0 Skeleton** | BR-001, INT-001, INT-004 | TC-001 |
| **M1.1 Next** | BR-002, INT-002, INT-003 | TC-005 |

## 8. Test cases

TC-001 Items list, open and save
Covers: BR-001, INT-001.1, INT-001.2, INT-001.3, INT-001.3x, INT-001.3→INT-001.3x, INT-001.3x→INT-001.2
Level: e2e · Priority: P0

TC-002 Delete an item
Covers: BE-001/AC1, INT-001.4, BE-001 (statement)
Level: e2e · Priority: P0

TC-003 Mail is sent through the stub
Covers: BE-001/AC2, INT-001.5
Level: integration (mail stub) · Priority: P0

TC-004 File is stored in the real sandbox
Covers: FE-001, INT-001.6
Level: smoke-real · Priority: P1

TC-005 Polling and extras
Covers: BR-002, INT-002.1, INT-002.2, INT-002.3
Level: e2e · Priority: P0

TC-006 Ambient calls
Covers: NFR-001, INT-003.1, INT-003.2, INT-003.3, (tooling: descriptive)
Level: e2e · Priority: P1

TC-007 Internal job and search
Covers: INT-004.1, INT-004.2, R-001
Level: integration · Priority: P1

### Test case index

| TC | Title | Level | Prio | Slice |
|---|---|---|---|---|
| TC-001 | Items | E | P0 | M1.0 |
| TC-002 | Delete | E | P0 | M1.0 |
| TC-003 | Mail | I | P0 | M1.0 (stub) |
| TC-004 | Store | S | P1 | M1.0 |
| TC-005 | Polling | E | P0 | M1.1 |
| TC-006 | Ambient | E | P1 | M1.1 |
| TC-007 | Internal | I | P1 | M1.0 |
