import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { useState } from 'react';
import type { WorkspaceDoc } from '@repo/workspace';
import { VariablePicker } from '@/features/variables/picker/components/VariablePicker';
import { ValueSourceInput } from '@/features/editor/ui/values/ValueSourceInput';
import { renderWithDoc } from '../../_test-utils';
import { addTestSet } from '../../_variableTestUtils';

function seedStatuses(doc: WorkspaceDoc) {
  for (const [id, name, variables, status] of [
    [
      'enabled',
      'Enabled',
      {
        'enabled.token': sizingToken('enabled.token'),
        'cascade.token': sizingToken('cascade.token'),
        'shadowed.token': sizingToken('shadowed.token'),
      },
      'enabled',
    ],
    [
      'reference',
      'Reference',
      {
        'reference.token': sizingToken('reference.token'),
        'cascade.token': sizingToken('cascade.token'),
        'shadowed.token': {
          name: 'shadowed.token',
          type: 'string' as const,
          value: { type: 'string' as const, source: 'winner' },
        },
      },
      'reference-only',
    ],
    [
      'disabled',
      'Disabled',
      { 'disabled.token': sizingToken('disabled.token') },
      'disabled',
    ],
  ] as const) {
    addTestSet(doc.variableStore, {
      id,
      name,
      variables,
    });
    doc.variableStore.setTokenSetStatus(id, status);
  }
}

function sizingToken(path: string) {
  return {
    name: path,
    type: 'sizing' as const,
    value: { type: 'sizing' as const, source: '8px' },
  };
}

function AutocompleteHarness() {
  const [text, setText] = useState('');
  return (
    <ValueSourceInput
      text={text}
      onTextChange={setText}
      onCommit={() => {}}
      compatibleTypes={['sizing']}
      variableType='sizing'
      ariaLabel='Token source'
    />
  );
}

function PropertyAutocompleteHarness() {
  const [text, setText] = useState('');
  return (
    <ValueSourceInput
      text={text}
      onTextChange={setText}
      onCommit={() => {}}
      compatibleTypes={['sizing']}
      variableType='sizing'
      directBindingOnly
      ariaLabel='Property source'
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
    expect(screen.queryByTitle(/^cascade\.token/)).toBeNull();
    expect(screen.queryByTitle(/^shadowed\.token/)).toBeNull();
    expect(screen.queryByTitle(/^disabled\.token/)).toBeNull();
  });

  it('offers enabled and Reference-only Tokens to alias autocomplete, never disabled', async () => {
    const { doc, user } = await renderWithDoc(<AutocompleteHarness />, {
      setup: seedStatuses,
    });

    const input = screen.getByRole('textbox', { name: 'Token source' });
    await user.click(input);
    await user.type(input, '{{');

    expect(await screen.findByText('enabled.token')).toBeTruthy();
    expect(await screen.findByText('reference.token')).toBeTruthy();
    expect(await screen.findByText('cascade.token')).toBeTruthy();
    expect(screen.getAllByText('cascade.token')).toHaveLength(1);
    expect(screen.queryByText('shadowed.token')).toBeNull();
    expect(screen.queryByText('disabled.token')).toBeNull();
    expect([...doc.variableStore.getFlatContext().keys()]).toEqual([
      'enabled.token',
      'cascade.token',
      'shadowed.token',
      'reference.token',
    ]);
    expect([...doc.variableStore.getEnabledPaths()]).toEqual(['enabled.token']);
  });

  it('offers only enabled winners in direct Property autocomplete', async () => {
    const { user } = await renderWithDoc(<PropertyAutocompleteHarness />, {
      setup: seedStatuses,
    });

    const input = screen.getByRole('textbox', { name: 'Property source' });
    await user.click(input);
    await user.type(input, '{{');

    expect(await screen.findByText('enabled.token')).toBeTruthy();
    expect(screen.queryByText('reference.token')).toBeNull();
    expect(screen.queryByText('cascade.token')).toBeNull();
    expect(screen.queryByText('shadowed.token')).toBeNull();
    expect(screen.queryByText('disabled.token')).toBeNull();
  });
});
