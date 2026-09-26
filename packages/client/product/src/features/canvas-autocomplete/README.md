# canvas-autocomplete

Ghost suggestions on the canvas from Inception `mercury-edit-2`, built on the `.crystal`
text of the open document.

    projection/ → window/ → transport → validation/ → voting/ → preview/ → accept/
                     ↑ editHistory/ (unidiffs + authored protection)   runtime/ (triggers, keys)

- `projection/` one `CrystalProjection` per document, ref-counted.
- `window/` `readWindow` → FIM prefix/suffix (insert) or region + unidiff history (edit); `<|` in user text is escaped.
- `editHistory/` last 10 s of committed user actions as unidiffs; `nodeId:attr` pairs the user touched are never overwritten by a suggestion.
- `validation/` lenient parse → `diff` against the window → allowed ops, window membership, `canAcceptChild`, AABB collision, budgets, authored cut.
- `voting/` canonical patch key (ids by position, numbers rounded) and `>= 2 of k`.
- `preview/` `LocalScene` ghosts and overrides under one owner; other owners win.
- `accept/` `runWorkspaceAction('Autocomplete')` wrapping `applyPatch`; refuses a moved revision.
- `runtime/` debounce, cancellation, keys (Tab / Shift+Tab / Escape), the transport seam E2E fixtures override.

Setting: Preferences → Canvas autocomplete (per user). Propagation (edit endpoint) is behind the
devtools Autocomplete tab until measured (`scripts/canvas-autocomplete/measure.ts`).
