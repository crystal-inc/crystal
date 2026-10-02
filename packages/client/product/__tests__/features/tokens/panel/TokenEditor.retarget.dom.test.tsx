/**
 * `useTokenDraft` seeds its state from `init` at MOUNT only, so re-pointing the
 * editor at another Token is a REMOUNT: every open mints a new target `key`
 * (`useTokenEditor`), and the call site keys the editor on it — React's
 * reset-with-key, no effect choreography. This locks that contract.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { parseTokenId, type Token } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';
import { TokenEditorPopover } from '@/features/tokens/panel/editor/TokenEditorPopover';
import { addTestSet } from '../../../_tokenTestUtils';
import { editTarget, renderTokenEditor } from './_tokenEditorHarness';

const SET_ID = 'retarget-set';
const ALPHA_ID = parseTokenId('var-alpha');
const BETA_ID = parseTokenId('var-beta');

function seed(doc: WorkspaceDoc) {
  addTestSet(doc.tokenStore, {
    id: SET_ID,
    name: 'Tokens',
    tokens: {
      alpha: {
        id: ALPHA_ID,
        name: 'alpha',
        type: 'color',
        value: { type: 'color', source: '#ff0000ff' },
      },
      beta: {
        id: BETA_ID,
        name: 'beta',
        type: 'color',
        value: { type: 'color', source: '#00ff00ff' },
      },
    } satisfies Record<string, Token>,
  });
}

describe('Token editor — re-targets via key remount', () => {
  afterEach(() => cleanup());

  it('alpha → beta updates the Name field (reset-with-key)', async () => {
    const onClose = vi.fn();
    const { rerender } = await renderTokenEditor(
      editTarget({ setId: SET_ID, tokenId: ALPHA_ID, path: 'alpha' }),
      { setup: seed, onClose },
    );

    const nameValue = () =>
      (screen.getByLabelText('Name') as HTMLInputElement).value;
    expect(nameValue()).toBe('alpha');

    const beta = editTarget({
      key: 2,
      setId: SET_ID,
      tokenId: BETA_ID,
      path: 'beta',
    });
    rerender(
      <TokenEditorPopover key={beta.key} target={beta} onClose={onClose} />,
    );

    expect(nameValue()).toBe('beta');
  });
});
