# Interactions (fixture)

## INT-001 Status demo
1. FE → BE `listItems()`.
2. FE → BE `getItem(id)`.
3. FE → BE `saveItem(id)`.
   - 3x. Stale version → reload (step 2).
4. FE → BE `deleteItem(id)`.
5. BE → EMAIL: send mail.
6. BE → STORAGE: store file.

## INT-002 Polling and extras
1. FE → BE `pollJob(id)` every 3 s.
2. FE → BE `getJob(id)`.
3. FE → BE `loadForm()` and `loadExtra()`.

## INT-003 Ambient calls
1. FE → BE `getSession()`.
2. FE → BE `listPositions()`.
3. FE → BE `openForm()`.

## INT-004 Internal and search
1. QUEUE → BE `runJob()` (internal).
2. FE → BE `searchItems(query)`.
