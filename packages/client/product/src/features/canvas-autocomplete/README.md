# canvas-autocomplete

Ghost suggestions on the canvas from Inception `mercury-edit-2`, built on the `.crystal`
text of the open document.

    projection/ → window/ → transport → validation/ → voting/ → preview/ → accept/
                     ↑ editHistory/ (unidiffs + authored protection)   runtime/ (triggers, keys)

- `projection/` one `CrystalProjection` per document, ref-counted.
- `window/` `readWindow` → FIM prefix/suffix (insert) or region + unidiff history (edit); `<|` in user text is escaped.
- `editHistory/` last 10 s of committed user actions as unidiffs; `nodeId:attr` pairs the user touched are never overwritten by a suggestion. Kept, like dismissals, until the document changes — a blur, page switch or path edit only drops the suggestion.
- `validation/` lenient parse → `diff` against the window → allowed ops, window membership, `canAcceptChild`, AABB collision, budgets, authored cut; the ghost renders the patch that survived the cut.
- `voting/` canonical patch key (ids by position, numbers rounded) and `>= 2 of k`.
- `preview/` `LocalScene` ghosts and overrides under one owner; other owners win.
- `accept/` `runWorkspaceAction('Autocomplete')` wrapping `applyPatch`; refuses a moved revision.
- `runtime/` debounce, cancellation, keys (Tab / Shift+Tab; Escape only while a ghost is shown — in flight it cancels and passes through), a pre-send size guard (`autocomplete.window-too-large`), the transport seam E2E fixtures override. A provider-failed slot is `provider-error`, never `unparseable`.

Setting: Preferences → Canvas autocomplete (per user). Propagation (edit endpoint) is behind the
devtools Autocomplete tab until measured (`scripts/canvas-autocomplete/measure.ts`).
