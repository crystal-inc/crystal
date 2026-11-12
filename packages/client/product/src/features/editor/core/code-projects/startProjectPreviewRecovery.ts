import type { AgentSessionModelOption } from '@repo/api-contracts';
import type { WorkspaceDoc } from '@repo/workspace';
import { modelPickerChoices } from '@/features/ai-agent/domain/modelPickerChoices';
import { getCurrentDoc } from '../engine/currentDoc';
import type { EditorPane } from '../workspace/EditorSpaceContext';
import { isWorkspaceEditable } from '../workspace/workspaceEditAuthority';
import type { WorkSpaceValue } from '../../templates/primary/WorkSpaceContext';
import type {
  CodePreviewSnapshot,
  CodeProjectReference,
} from './codeProjectPreviews';

interface RecoveryEditor {
  getAnchor(): string | null;
  getPanes(): readonly EditorPane[];
  getMaximizedPaneId(): string | null;
}
interface RecoveryDependencies {
  readonly doc: WorkspaceDoc;
  readonly models: readonly AgentSessionModelOption[];
  readonly editor: RecoveryEditor | null;
  readonly startChat: WorkSpaceValue['startChat'];
  readonly waitForReady?: (documentId: string) => Promise<void>;
}

/** A recovery can only claim the project the reader is currently looking at. */
export async function startProjectPreviewRecovery(
  { doc, models, editor, startChat, waitForReady }: RecoveryDependencies,
  ref: CodeProjectReference,
  snapshot: CodePreviewSnapshot,
  signal: AbortSignal,
): Promise<string | null> {
  const model = modelPickerChoices(models).find(
    (candidate) => candidate.executionLocation === 'device',
  );
  const admitted = () => {
    if (
      signal.aborted ||
      getCurrentDoc() !== doc ||
      doc.id !== ref.workspaceId ||
      !isWorkspaceEditable(doc) ||
      !editor ||
      snapshot.runtime.phase !== 'failed'
    )
      return false;
    if (
      snapshot.project &&
      (snapshot.project.id !== ref.id ||
        (snapshot.project.workspaceId &&
          snapshot.project.workspaceId !== doc.id))
    )
      return false;
    const anchor = editor.getAnchor();
    const maximized = editor.getMaximizedPaneId();
    return editor
      .getPanes()
      .some(
        (pane) =>
          !pane.hidden &&
          (pane.anchor === null || pane.anchor === anchor) &&
          (maximized === null || maximized === pane.id) &&
          pane.tabs.some(
            (tab) =>
              pane.activeViewId === tab.adapter.descriptor.viewId &&
              !tab.adapter.signal.aborted &&
              tab.adapter.browser?.workspaceId === ref.workspaceId &&
              tab.adapter.browser.codeProject?.id === ref.id,
          ),
      );
  };
  if (!model || !admitted()) return null;

  // Readiness borrows this original document; neither an abort nor navigation can retarget submission.
  if (waitForReady) {
    const ready = await new Promise<boolean>((resolve) => {
      const finish = (value: boolean) => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      };
      const abort = () => finish(false);
      signal.addEventListener('abort', abort, { once: true });
      void Promise.resolve()
        .then(() => {
          if (!signal.aborted) return waitForReady(doc.id);
        })
        .then(
          () => finish(!signal.aborted),
          () => finish(false),
        );
    });
    if (!ready || !admitted()) return null;
  }
  const startupFailure = {
    projectId: ref.id,
    workspaceId: ref.workspaceId,
    directory: snapshot.project?.directory ?? null,
    command: snapshot.project?.preview?.command ?? null,
    error: snapshot.runtime.error,
    logs: snapshot.runtime.logs.slice(-8000),
  };
  const content = `Start the preview for code project "${ref.name}" (${ref.id}). Diagnose the startup failure below, fix the cause, and update the saved preview configuration if needed.\n\n${JSON.stringify(startupFailure)}`;
  return new Promise((resolve, reject) => {
    const finish = (sessionId: string | null) => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted) resolve(null);
      else if (sessionId) resolve(sessionId);
      else reject(new Error('Preview recovery could not start.'));
    };
    const abort = () => finish(null);
    signal.addEventListener('abort', abort, { once: true });
    if (!admitted()) {
      signal.removeEventListener('abort', abort);
      resolve(null);
      return;
    }
    try {
      if (!startChat(content, model.id, finish)) finish(null);
    } catch {
      finish(null);
    }
  });
}
