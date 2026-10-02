# canvas-autocomplete

Ghost suggestions on the canvas from Inception `mercury-edit-2`, built on the `.crystal`
text of the open document.

The server prepends a versioned `.crystal` comment with design-continuation rules to the
provider request for both FIM and Next Edit. This comment is transient model context: it is
not saved in the document, and candidate validation compares against the original file.

    projection/ → window/ → transport → validation/ → voting/ → preview/ → accept/
                     ↑ editHistory/ (unidiffs + authored protection)   runtime/ (triggers, keys)

- `projection/` one `CrystalProjection` per document, ref-counted.
- `window/` prints the complete canonical `design.crystal` when it fits; otherwise `readWindow` supplies a bounded view. FIM splits at the selected sibling, preserving later siblings in the suffix. Edit uses a selected-node region and real-line unidiff history. `<|` in user text is escaped.
- `editHistory/` last 10 s of committed attribute and text edits as unidiffs; `nodeId:attr` pairs the user touched are never overwritten by a suggestion. Kept, like dismissals, until the document changes — a blur, page switch or path edit only drops the suggestion.
- `validation/` lenient parse → `diff` against the window → allowed ops, window membership, component references, `canAcceptChild`, sibling collision, repeated-spacing and clipping checks, budgets, authored cut; the ghost renders the patch that survived the cut. The parser repairs duplicate IDs on newly inserted nodes, while existing node identity, locked/hidden targets and component sources remain protected. A complete valid insert prefix can survive a provider output limit or an overlong clipped continuation. A conservative geometry fallback handles a clear visual row end or one missing slot when no model reply is valid (excluding provider failures). For edits, a model-confirmed style change can extend across equivalent siblings beyond the bounded edit region.
- `voting/` canonical patch key (ids by position, numbers rounded) and `>= 2 of k`.
- `preview/` `LocalScene` ghosts and overrides, including component removal and text changes, under one owner; other owners win. The caption states the number of layers Tab will change.
- `accept/` `runWorkspaceAction('Autocomplete')` wrapping `applyPatch`; refuses a moved revision and rolls back the entire suggestion if any operation fails.
- `runtime/` debounce, cancellation, keys (Tab / Shift+Tab; Escape only while a ghost is shown — in flight it cancels and passes through), a pre-send size guard (`autocomplete.window-too-large`), the transport seam E2E fixtures override. A provider-failed slot is `provider-error`, never `unparseable`.

Setting: Preferences → Canvas autocomplete (per user). Autocomplete remains opt-in; when enabled,
style propagation is on by default. Devtools can turn propagation off for diagnosis. Older stored
`false` values were the former experimental default and migrate to on.

After HTTP 429, the session waits one minute before sending again. Triggers during the pause
replace the pending request, so only the latest selection/document state is requested.

Edit regions are capped at 1,500 characters (including escaped text and the cursor). Small
parents are rewritten whole; large parents expose complete siblings near the latest edit,
with the rest of the window left as context. An oversized single subtree falls back to insert.
Interrupted insert replies keep their longest complete, validated line prefix, including when
the provider reports `stop` despite an unfinished tag. A token-limited edit reply is still
rejected, because shortening a rewritten region could erase existing content.

The edit region can cover only part of a large repeated series. Style propagation requires one
recent, unambiguous attribute edit and at least one matching edit from the model; it skips authored,
hidden, locked and bound peers, then revalidates the full patch. The caption shows the actual number
of layers in that patch. The synthetic live audit and offline replay are in `docs/audits/`; neither
proves quality on varied real design work, which still needs continued manual evaluation.
