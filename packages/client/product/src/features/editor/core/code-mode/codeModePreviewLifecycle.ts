import {
  codeProjectPreviewKey,
  sameCodeProjectPreview,
  type CodeProjectReference,
} from '../code-projects/codeProjectPreviews';
import type { EditorPaneContent } from '../workspace/EditorSpaceContext';

interface PreviewPorts {
  getVisibleContents(): readonly EditorPaneContent[];
  create(project: CodeProjectReference): EditorPaneContent | null;
  /** undefined returns to Design; null reserves an empty presentation while preparing. */
  present(content: EditorPaneContent | null | undefined): void;
  start(project: CodeProjectReference): void;
}
const matches = (content: EditorPaneContent, project: CodeProjectReference) =>
  content.adapter.browser?.workspaceId === project.workspaceId &&
  sameCodeProjectPreview(content.adapter.browser.codeProject, project);

/** Presentation owns guests, never navigation, pane records or persisted layout. */
export function createCodeModePreviewLifecycle(ports: PreviewPorts) {
  // Retain detached and failed-close guests until native closure is confirmed.
  const owned = new Map<
    string,
    { content: EditorPaneContent; ephemeral: boolean }
  >();
  let shown: EditorPaneContent | null = null;
  const hide = () => {
    shown = null;
    ports.present(undefined);
  };
  return {
    prepare() {
      ports.present(null);
    },
    open(
      project: CodeProjectReference,
      ephemeral: boolean,
      alreadyStarted?: true,
    ) {
      const key = codeProjectPreviewKey(project);
      const existing = ports
        .getVisibleContents()
        .find(
          (content) =>
            !content.adapter.signal.aborted && matches(content, project),
        );
      let content = existing ?? owned.get(key)?.content;
      if (!content) {
        content = ports.create(project) ?? undefined;
        if (!content) return false;
        // Capture ownership before publishing: a partial open must still be closed.
        owned.set(key, { content, ephemeral });
      }
      shown = content;
      ports.present(content);
      if (!alreadyStarted) ports.start(project);
      return true;
    },
    hide,
    async close(project: CodeProjectReference) {
      const key = codeProjectPreviewKey(project);
      const entry = owned.get(key);
      if (shown && matches(shown, project)) {
        shown = null;
        ports.present(null);
      }
      // Borrowed Design content remains owned by its original pane.
      if (!entry) return;
      entry.content.close();
      await entry.content.adapter.browser?.getSession()?.close();
      if (owned.get(key) === entry) owned.delete(key);
    },
    dispose() {
      hide();
      for (const [key, entry] of owned) {
        entry.content.close();
        // The pool lease's close callback still needs the retained session handle.
        if (!entry.ephemeral) owned.delete(key);
      }
    },
  };
}
