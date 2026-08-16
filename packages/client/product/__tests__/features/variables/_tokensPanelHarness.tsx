/**
 * Mount harness for the Tokens left panel.
 *
 * The panel is document-only: every section reads the workspace document
 * through the Token domain hooks, so a real in-memory `WorkspaceDoc` is the
 * whole environment it needs.
 */
import type { WorkspaceDoc } from '@repo/workspace';
import { VariablesView } from '@/features/variables/panel';
import { renderWithDoc } from '../../_test-utils';

interface RenderTokensPanelOptions {
  setup?: (doc: WorkspaceDoc) => void | Promise<void>;
}

export function renderTokensPanel(options: RenderTokensPanelOptions = {}) {
  return renderWithDoc(
    <VariablesView onClose={() => {}} onOpenAdvanced={() => {}} />,
    options.setup ? { setup: options.setup } : {},
  );
}
