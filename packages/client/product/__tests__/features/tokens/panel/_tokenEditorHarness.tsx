import { expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import type { TokenEditorTarget } from '@/features/tokens/panel/editor/useTokenEditor';
import { TokenEditorPopover } from '@/features/tokens/panel/editor/TokenEditorPopover';
import { renderWithDoc, type RenderWithDocOptions } from '../../../_test-utils';

export function createTarget(
  input: Partial<
    Omit<Extract<TokenEditorTarget, { mode: 'create' }>, 'mode'>
  > = {},
): TokenEditorTarget {
  return {
    mode: 'create',
    key: 1,
    anchor: null,
    type: null,
    prefix: null,
    value: null,
    onCreated: null,
    returnFocus: null,

    ...input,
  };
}

export function editTarget(
  input: Omit<
    Extract<TokenEditorTarget, { mode: 'edit' }>,
    'mode' | 'key' | 'anchor'
  > &
    Partial<
      Pick<Extract<TokenEditorTarget, { mode: 'edit' }>, 'key' | 'anchor'>
    >,
): TokenEditorTarget {
  return { mode: 'edit', key: 1, anchor: null, ...input };
}

/**
 * Renders the anchored Token editor over a real `WorkspaceDoc`, keyed on its
 * target, and waits for its initial focus to land on Name. That focus moves
 * asynchronously (`FloatingFocusManager`), so a test typing into another field
 * straight away could otherwise have its keystrokes pulled into Name mid-way.
 */
export async function renderTokenEditor(
  target: TokenEditorTarget,
  options: {
    setup?: (doc: WorkspaceDoc) => void | Promise<void>;
    onClose?: () => void;
    userEventOptions?: RenderWithDocOptions['userEventOptions'];
  } = {},
) {
  const popover = (current: TokenEditorTarget) => (
    <TokenEditorPopover
      key={current.key}
      target={current}
      onClose={options.onClose ?? (() => {})}
    />
  );
  const result = await renderWithDoc(popover(target), {
    ...(options.setup ? { setup: options.setup } : {}),
    ...(options.userEventOptions
      ? { userEventOptions: options.userEventOptions }
      : {}),
  });
  const waitForNameFocus = () =>
    waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText('Name')),
    );
  await waitForNameFocus();
  return {
    ...result,
    async reopen(next: TokenEditorTarget) {
      result.rerender(<></>);
      expect(
        screen.queryByRole('dialog', { name: /^(Edit|New) Token$/ }),
      ).toBeNull();
      result.rerender(popover(next));
      await waitForNameFocus();
    },
  };
}
