import type { WorkspaceDoc } from '@repo/workspace';
import type { TokenEditorTarget } from '@/features/tokens/panel/editor/useTokenEditor';
import { TokenEditorPopover } from '@/features/tokens/panel/editor/TokenEditorPopover';
import { renderWithDoc, type RenderWithDocOptions } from '../../../_test-utils';

export function createTarget(
  input: Partial<Omit<Extract<TokenEditorTarget, { mode: 'create' }>, 'mode'>> = {},
): TokenEditorTarget {
  return { mode: 'create', key: 1, anchor: null, type: null, prefix: null, ...input };
}

export function editTarget(
  input: Omit<Extract<TokenEditorTarget, { mode: 'edit' }>, 'mode' | 'key' | 'anchor'> &
    Partial<Pick<Extract<TokenEditorTarget, { mode: 'edit' }>, 'key' | 'anchor'>>,
): TokenEditorTarget {
  return { mode: 'edit', key: 1, anchor: null, ...input };
}

/** Renders the anchored Token editor over a real `WorkspaceDoc`, keyed on its target. */
export function renderTokenEditor(
  target: TokenEditorTarget,
  options: {
    setup?: (doc: WorkspaceDoc) => void | Promise<void>;
    onClose?: () => void;
    userEventOptions?: RenderWithDocOptions['userEventOptions'];
  } = {},
) {
  return renderWithDoc(
    <TokenEditorPopover key={target.key} target={target} onClose={options.onClose ?? (() => {})} />,
    {
      ...(options.setup ? { setup: options.setup } : {}),
      ...(options.userEventOptions ? { userEventOptions: options.userEventOptions } : {}),
    },
  );
}
