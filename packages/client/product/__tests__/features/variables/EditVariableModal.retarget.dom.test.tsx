/**
 * The modal takes `editPath` / `defaultType` as PROPS, but `useTokenDraft`
 * seeds its state from `init` at MOUNT only. Re-targeting (host re-points it at
 * another token — edit A → edit B) is therefore a REMOUNT: the call sites
 * (`TokensView` / `TokensWorkbench`) key the modal on its target
 * (the serialized launch set / ID / path tuple), so a new target mounts a fresh draft — React's
 * reset-with-key, no effect choreography. This test mirrors that keying and
 * locks the contract: a keyed re-render reflects the new target.
 */
import { describe, expect, it, afterEach, vi } from 'vitest';
import { screen, cleanup } from '@testing-library/react';
import { parseTokenId, type Token, type TokenId } from '@repo/engine/variables';
import type { WorkspaceDoc } from '@repo/workspace';
import { EditTokenModal } from '@/features/variables/shared/components/EditVariableModal';
import { renderWithDoc } from '../../_test-utils';
import { addTestSet } from '../../_variableTestUtils';

const SET_ID = 'retarget-set';
const ALPHA_ID = parseTokenId('var-alpha');
const BETA_ID = parseTokenId('var-beta');

/** The target key the call sites compute (TokensView / TokensWorkbench). */
const targetKey = (
  editSetId: string | null,
  editTokenId: TokenId | null,
  editPath: string | null,
  defaultType: string | null,
) => JSON.stringify(editTokenId !== null
  ? ['edit', editSetId, editTokenId, editPath]
  : ['new', defaultType]);

function seed(doc: WorkspaceDoc) {
  addTestSet(doc.tokenStore, {
    id: SET_ID,
    name: 'Tokens',
    tokens: {
      alpha: { id: ALPHA_ID, name: 'alpha', type: 'color', value: { type: 'color', source: '#ff0000ff' } },
      beta: { id: BETA_ID, name: 'beta', type: 'color', value: { type: 'color', source: '#00ff00ff' } },
    } satisfies Record<string, Token>,
  });
}

describe('EditTokenModal — re-targets via key remount', () => {
  afterEach(() => cleanup());

  it('editPath alpha → beta updates the Name field (reset-with-key)', async () => {
    const onClose = vi.fn();
    const { rerender } = await renderWithDoc(
      <EditTokenModal
        key={targetKey(SET_ID, ALPHA_ID, 'alpha', null)}
        setId={SET_ID}
        editSetId={SET_ID}
        editTokenId={ALPHA_ID}
        editPath="alpha"
        defaultType={null}
        onClose={onClose}
      />,
      { setup: seed },
    );

    const nameValue = () => (screen.getByLabelText('Name') as HTMLInputElement).value;
    expect(nameValue()).toBe('alpha');

    // Same modal, new target key → React remounts it and useTokenDraft
    // re-seeds from the new `editPath`.
    rerender(
      <EditTokenModal
        key={targetKey(SET_ID, BETA_ID, 'beta', null)}
        setId={SET_ID}
        editSetId={SET_ID}
        editTokenId={BETA_ID}
        editPath="beta"
        defaultType={null}
        onClose={onClose}
      />,
    );

    expect(nameValue()).toBe('beta');
  });
});
