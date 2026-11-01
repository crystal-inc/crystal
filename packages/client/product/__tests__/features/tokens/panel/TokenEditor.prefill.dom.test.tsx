import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { getTestToken } from '../../../_tokenTestUtils';
import { createTarget, renderTokenEditor } from './_tokenEditorHarness';

afterEach(cleanup);

const SET_ID = 'prefill-set';
const setup = (doc: WorkspaceDoc) => {
  doc.tokenStore.addSet({ id: SET_ID, name: 'Tokens', tokens: {} });
};

describe('Token editor opened from a field value', () => {
  it('opens holding the value it was given, on that value\'s type', async () => {
    await renderTokenEditor(
      createTarget({ type: 'sizing', value: { type: 'sizing', source: '257' } }),
      { setup },
    );
    expect((screen.getByLabelText('Value') as HTMLInputElement).value).toBe('257');
    expect(screen.queryByRole('radiogroup', { name: 'Type' })).toBeNull();
    // Still nameless, so it cannot be created yet.
    expect((screen.getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('reports the created Token so the caller can bind it', async () => {
    const onCreated = vi.fn();
    const { user, doc } = await renderTokenEditor(
      createTarget({
        type: 'sizing',
        value: { type: 'sizing', source: '257' },
        onCreated,
      }),
      { setup },
    );

    await user.keyboard('size.custom');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith({ name: 'size.custom', type: 'sizing' }),
    );
    expect(getTestToken(doc.tokenStore, SET_ID, 'size.custom')?.value).toEqual({
      type: 'sizing',
      source: '257',
    });
  });

  it('does not report anything when the create is cancelled', async () => {
    const onCreated = vi.fn();
    const { user } = await renderTokenEditor(
      createTarget({ type: 'sizing', value: { type: 'sizing', source: '257' }, onCreated }),
      { setup },
    );
    await user.keyboard('size.custom');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCreated).not.toHaveBeenCalled();
  });
});
