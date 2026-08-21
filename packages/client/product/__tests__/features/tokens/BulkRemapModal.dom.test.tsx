import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import * as Y from 'yjs';

import { BulkRemapModal } from '@/features/tokens/bulk-remap/components/BulkRemapModal';
import { renderWithDoc } from '../../_test-utils';
import { addTestSet } from '../../_tokenTestUtils';

describe('BulkRemapModal', () => {
  afterEach(() => cleanup());

  it('shows exact InvalidName validation when replacing the whole path with empty text', async () => {
    const { user } = await renderWithDoc(
      <BulkRemapModal open setId='tokens' onClose={() => {}} />,
      {
        setup: (doc) => {
          addTestSet(doc.tokenStore, {
            id: 'tokens',
            name: 'Tokens',
            tokens: {
              'only.path': {
                name: 'only.path',
                type: 'number',
                value: { type: 'number', source: '1' },
              },
            },
          });
        },
      },
    );

    await user.type(
      screen.getByLabelText('Find (substring match)'),
      'only.path',
    );
    await user.click(screen.getByRole('button', { name: 'Remap 1' }));

    expect(await screen.findByText('Token path cannot be empty')).toBeTruthy();
    expect(screen.queryByText(/target already exists/i)).toBeNull();
  });

  it('keeps the modal open and renders an exact pre-batch lookup conflict', async () => {
    const { user } = await renderWithDoc(
      <BulkRemapModal open setId='tokens' onClose={() => {}} />,
      {
        setup: (doc) => {
          addTestSet(doc.tokenStore, {
            id: 'tokens',
            name: 'Tokens',
            tokens: {
              'only.path': {
                name: 'only.path',
                type: 'number',
                value: { type: 'number', source: '1' },
              },
            },
          });
          const set = doc.ydoc
            .getMap<Y.Map<unknown>>('tokenSets')
            .get('tokens')!;
          const tokens = set.get('tokens') as Y.Map<Y.Map<unknown>>;
          const duplicate = new Y.Map<unknown>();
          duplicate.set('path', 'only.path');
          duplicate.set('type', 'number');
          duplicate.set('value', { type: 'number', source: '2' });
          tokens.set('var-remote-conflict', duplicate);
        },
      },
    );

    await user.type(
      screen.getByLabelText('Find (substring match)'),
      'only.path',
    );
    await user.type(screen.getByLabelText('Replace with'), 'next.path');
    await user.click(screen.getByRole('button', { name: 'Remap 2' }));

    expect(await screen.findByText(/target already exists/i)).toBeTruthy();
    expect(
      screen.getByRole('dialog', { name: 'Bulk remap tokens' }),
    ).toBeTruthy();
  });
});
