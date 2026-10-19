import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import type { OperationResult } from '@repo/workspace/operations';
import {
  canonicalizeTextFontSize,
  textSchema,
  findParagraphRangeAt,
  type NodeId,
  type ListKind,
} from '@repo/engine/nodes';
import { applyTextMark } from '@/features/editor/core/operations/text/applyTextMark';
import { applyParagraphAttr } from '@/features/editor/core/operations/text/applyParagraphAttr';
import { applyListKind } from '@/features/editor/core/operations/text/applyListKind';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getActiveTextEditingContext } from '@/features/text-editor/activeContext';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { captureEditedTextCreationProperties } from '@/features/editor/core/text-creation-properties/captureCurrentTextCreationProperties';
import type { TextEditScope } from './editScope';
import type { Mark } from 'prosemirror-model';
import type { EditorView } from 'prosemirror-view';

const ok: OperationResult = { ok: true };

/**
 * Scope-aware write dispatcher for the Text property panel. One entry point
 * per "kind of edit" (mark, paragraph attr, list); each picks the right
 * target based on the `TextEditScope`:
 *
 *  - `whole`: panel fans the write across every selected text node's whole
 *    fragment via the canonical product operations (one atomic per click).
 *  - `range`: writes restricted to the PM selection's range on the active
 *    editor's node. Same canonical ops, with `range` set.
 *  - `cursor`: behavior diverges by kind:
 *      * marks (inline typography) — set PM `storedMarks` on the live view.
 *        Standard PM idiom for "what the next-typed character will inherit";
 *        no Yjs write, no undo entry, panel re-derives from the new
 *        storedMarks. Avoids the surprising "click Bold with caret collapsed
 *        bolds the whole paragraph" that a whole-fragment fallback would do.
 *      * paragraph attrs (textAlign, paragraphSpacing, …) — apply to the
 *        paragraph containing the cursor. Matches the keymap-driven shortcut
 *        behavior (Cmd+L / Cmd+E / Cmd+R only re-align the current paragraph).
 *      * list kind (none / bullet / ordered) — same: only the containing
 *        paragraph's list status changes.
 *
 * Each cursor-mode write narrows the affected scope to "right here", which is
 * the natural mental model of a collapsed cursor.
 */

/** Apply an inline typography mark across the scope. */
export async function applyMarkAtScope(
  scope: TextEditScope,
  nodeIds: readonly NodeId[],
  markName: string,
  value: unknown,
  tokenRef?: string | null,
  scene?: WorkspaceSceneContext,
): Promise<OperationResult> {
  if (scope.kind === 'whole') {
    return applyTextMark({ nodeIds, markName, value, tokenRef }, scene);
  }
  const context = getActiveTextEditingContext();
  const activeContext =
    context?.nodeId === scope.nodeId &&
    !context.view.isDestroyed &&
    (!scene ||
      scene.graph.getNode(scope.nodeId)?.components.text?.doc ===
        context.fragment)
      ? context
      : null;
  activeContext?.view.focus();
  if (scope.kind === 'range') {
    return applyTextMark(
      {
        nodeIds: [scope.nodeId],
        markName,
        value,
        tokenRef,
        range: { from: scope.from, to: scope.to },
      },
      scene,
    );
  }
  // cursor mode — push the mark onto the active PM view's storedMarks so the
  // next-typed character inherits it. No fragment mutation; no undo entry.
  if (activeContext) {
    setStoredMarkOnView(activeContext.view, markName, value, tokenRef ?? null);
  }
  return ok;
}

/** Apply a paragraph-level attribute across the scope. */
export async function applyParagraphAttrAtScope(
  scope: TextEditScope,
  nodeIds: readonly NodeId[],
  attrName: string,
  value: unknown,
  scene?: WorkspaceSceneContext,
): Promise<OperationResult> {
  if (scope.kind === 'whole') {
    return applyParagraphAttr({ nodeIds, attrName, value }, scene);
  }
  if (scope.kind === 'range') {
    return applyParagraphAttr(
      {
        nodeIds: [scope.nodeId],
        attrName,
        value,
        range: { from: scope.from, to: scope.to },
      },
      scene,
    );
  }
  const range = paragraphRangeForCursor(scope.nodeId, scope.pos, scene);
  if (!range) return ok;
  return applyParagraphAttr(
    {
      nodeIds: [scope.nodeId],
      attrName,
      value,
      range,
    },
    scene,
  );
}

/** Apply a list kind across the scope. */
export async function applyListKindAtScope(
  scope: TextEditScope,
  nodeIds: readonly NodeId[],
  kind: ListKind,
  scene?: WorkspaceSceneContext,
): Promise<OperationResult> {
  if (scope.kind === 'whole') {
    return applyListKind({ nodeIds, kind }, scene);
  }
  if (scope.kind === 'range') {
    return applyListKind(
      {
        nodeIds: [scope.nodeId],
        kind,
        range: { from: scope.from, to: scope.to },
      },
      scene,
    );
  }
  const range = paragraphRangeForCursor(scope.nodeId, scope.pos, scene);
  if (!range) return ok;
  return applyListKind({ nodeIds: [scope.nodeId], kind, range }, scene);
}

/** Apply the node-level vertical alignment and capture the edited text source. */
export async function applyTextVerticalAlign(
  nodeIds: readonly NodeId[],
  value: 'top' | 'middle' | 'bottom',
  scene?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const doc = scene?.doc ?? getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  const result = await runWorkspaceAction(
    doc,
    EDIT_LABEL.verticalAlign,
    () => {
      const graph = scene?.graph ?? requireGraph();
      for (const nodeId of nodeIds) {
        if (!graph.getNode(nodeId)?.components.text) continue;
        graph.updateComponent(nodeId, 'text', { verticalAlign: value });
      }
      return ok;
    },
    scene?.captureSelection,
  );
  if (result.ok) {
    captureEditedTextCreationProperties(nodeIds, 'active-editor', scene);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/**
 * Push `{ value, tokenRef }` onto a PM view's storedMarks for `markName`.
 * PM merges the new mark into the current mark set (replacing any same-type
 * mark via `addToSet`'s "one mark per type" semantics).
 */
function setStoredMarkOnView(
  view: EditorView,
  markName: string,
  value: unknown,
  tokenRef: string | null,
): void {
  const markType = textSchema.marks[markName];
  if (!markType) return;
  let canonicalValue = value;
  if (markName === 'fontSize') {
    const fontSize = canonicalizeTextFontSize(value);
    if (fontSize === null) return;
    canonicalValue = fontSize;
  }
  const current = view.state.storedMarks ?? view.state.selection.$from.marks();
  const next = markType
    .create({ value: canonicalValue, tokenRef })
    .addToSet(current);
  view.dispatch(view.state.tr.setStoredMarks(next));
}

/**
 * Cursor-only live edit for ProseMirror stored marks. It intentionally never
 * touches the Yjs fragment: a scrub changes what the next typed character
 * inherits, while cancel restores the exact prior stored-mark set.
 */
export class StoredMarkLiveEditSession {
  private view: EditorView | null = null;
  private snapshot: readonly Mark[] | null = null;
  private active = false;

  begin(): void {
    if (this.active) throw new Error('Stored-mark live edit is already active');
    const context = getActiveTextEditingContext();
    if (!context)
      throw new Error('Stored-mark live edit requires an active text editor');
    context.view.focus();
    this.view = context.view;
    this.snapshot = context.view.state.storedMarks;
    this.active = true;
  }

  preview(
    markName: string,
    value: unknown,
    tokenRef: string | null = null,
  ): void {
    if (!this.active || !this.view) return;
    if (getActiveTextEditingContext()?.view !== this.view) {
      this.cancel();
      throw new Error('Stored-mark live-edit target changed');
    }
    setStoredMarkOnView(this.view, markName, value, tokenRef);
  }

  commit(): void {
    this.finish();
  }

  cancel(): void {
    if (!this.active || !this.view) return;
    this.view.dispatch(
      this.view.state.tr.setStoredMarks(
        this.snapshot ? [...this.snapshot] : null,
      ),
    );
    this.finish();
  }

  private finish(): void {
    this.active = false;
    this.view = null;
    this.snapshot = null;
  }
}

/**
 * Resolve the cursor's containing-paragraph range against the live scene
 * graph. We read the text component off the active editor's node rather
 * than going through the PM view because the fragment + cursor live in
 * sync via y-prosemirror; the headless walk inside `findParagraphRangeAt`
 * matches what PM would resolve on the live view.
 */
function paragraphRangeForCursor(
  nodeId: NodeId,
  pos: number,
  scene?: WorkspaceSceneContext,
): { from: number; to: number } | null {
  try {
    const node = (scene?.graph ?? requireGraph()).getNode(nodeId);
    const fragment = node?.components.text?.doc;
    if (!fragment) return null;
    return findParagraphRangeAt(fragment, pos);
  } catch {
    return null;
  }
}
