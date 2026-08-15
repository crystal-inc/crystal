import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import type { WorkspaceDoc } from '@repo/workspace';
import { VariablePicker } from '@/features/variables/picker/components/VariablePicker';
import { ValueSourceInput } from '@/features/editor/ui/values/ValueSourceInput';
import { renderWithDoc } from '../../_test-utils';
import { addTestSet } from '../../_variableTestUtils';

function seedStatuses(doc: WorkspaceDoc) {
  for (const [id, name, path, status] of [
    ['enabled', 'Enabled', 'enabled.token', 'enabled'],
    ['reference', 'Reference', 'reference.token', 'reference-only'],
    ['disabled', 'Disabled', 'disabled.token', 'disabled'],
  ] as const) {
    addTestSet(doc.variableStore, {
      id,
      name,
      variables: {
        [path]: {
          name: path,
          type: 'sizing',
          value: { type: 'sizing', source: '8px' },
        },
      },
    });
    doc.variableStore.setTokenSetStatus(id, status);
  }
}

function AutocompleteHarness() {
  const [text, setText] = useState('');
  return (
    <ValueSourceInput
      text={text}
      onTextChange={setText}
      onCommit={() => {}}
      compatibleTypes={['sizing']}
      variableType="sizing"
      ariaLabel="Token source"
    />
  );
}

describe('Token Set status availability', () => {
  afterEach(cleanup);

  it('offers only enabled Tokens in the direct Property picker', async () => {
    await renderWithDoc(
      <VariablePicker
        target={{ kind: 'transform', field: 'width' }}
        anchorRect={new DOMRect(0, 0, 100, 20)}
        onBind={vi.fn()}
        onDetach={vi.fn()}
        onClose={vi.fn()}
      />,
      { setup: seedStatuses },
    );

    expect(await screen.findByTitle(/^enabled\.token/)).toBeTruthy();
    expect(screen.queryByTitle(/^reference\.token/)).toBeNull();
    expect(screen.queryByTitle(/^disabled\.token/)).toBeNull();
  });

  it('offers enabled and Reference-only Tokens to alias autocomplete, never disabled', async () => {
    const { doc } = await renderWithDoc(<AutocompleteHarness />, {
      setup: seedStatuses,
    });

    fireEvent.focus(screen.getByRole('textbox', { name: 'Token source' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Token source' }), {
      target: { value: '{' },
    });

    expect(await screen.findByText('enabled.token')).toBeTruthy();
    expect(await screen.findByText('reference.token')).toBeTruthy();
    expect(screen.queryByText('disabled.token')).toBeNull();
    expect([...doc.variableStore.getFlatContext().keys()]).toEqual([
      'enabled.token',
      'reference.token',
    ]);
    expect([...doc.variableStore.getEnabledPaths()]).toEqual(['enabled.token']);
  });
});
