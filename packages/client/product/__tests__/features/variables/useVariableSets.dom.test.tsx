import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import React, { Profiler, useState } from 'react';

import {
  useVariableAtPath,
  useVariableById,
  useVariableCollections,
  useVariableModes,
  useVariableSets,
} from '@/features/editor/core/variables';
import { renderWithDoc } from '../../_test-utils';
import { addTestSet, setTestVariable } from '../../_variableTestUtils';

function Harness({ onRead }: { onRead: (sets: ReturnType<typeof useVariableSets>) => void }) {
  const sets = useVariableSets();
  return <button onClick={() => onRead(sets)}>read sets</button>;
}

function SelectorHarness() {
  const atPath = useVariableAtPath('set', null);
  const byId = useVariableById(null);
  const modes = useVariableModes();
  const collections = useVariableCollections();
  const [modesMutation, setModesMutation] = useState('not-run');
  const [collectionsMutation, setCollectionsMutation] = useState('not-run');
  return (
    <>
      <div data-testid="at-path-frozen">{String(Object.isFrozen(atPath))}</div>
      <div data-testid="by-id-frozen">{String(Object.isFrozen(byId))}</div>
      <button
        onClick={() => {
          try {
            (modes as Map<string, unknown>).clear();
            setModesMutation('succeeded');
          } catch {
            setModesMutation('threw');
          }
        }}
      >
        mutate modes
      </button>
      <div data-testid="modes-mutation">{modesMutation}</div>
      <button
        onClick={() => {
          try {
            (collections as Map<string, unknown>).clear();
            setCollectionsMutation('succeeded');
          } catch {
            setCollectionsMutation('threw');
          }
        }}
      >
        mutate collections
      </button>
      <div data-testid="collections-mutation">{collectionsMutation}</div>
    </>
  );
}

describe('useVariableSets', () => {
  afterEach(cleanup);

  it('keeps snapshots stable for unrelated updates and publishes variable edits', async () => {
    let latestSets: ReturnType<typeof useVariableSets> | undefined;
    let commits = 0;
    const { doc } = await renderWithDoc(
      <Profiler id="sets" onRender={() => commits++}>
        <Harness onRead={(sets) => (latestSets = sets)} />
      </Profiler>,
      {
        setup: (workspace) => {
          addTestSet(workspace.variableStore, {
            id: 'set',
            name: 'Set',
            variables: {},
          });
        },
      },
    );
    fireEvent.click(screen.getByRole('button', { name: 'read sets' }));
    const firstSets = latestSets;
    const initialCommitCount = commits;

    act(() => doc.variableStore.setBaseFontSize(17));

    await waitFor(() => {
      expect(commits).toBeGreaterThan(initialCommitCount);
    });
    fireEvent.click(screen.getByRole('button', { name: 'read sets' }));
    expect(latestSets).toBe(firstSets);

    const beforeVariableCommitCount = commits;
    act(() => {
      setTestVariable(doc.variableStore, 'set', 'spacing.base', {
        type: 'number',
        name: 'spacing.base',
        value: { type: 'number', source: '8' },
      });
    });
    await waitFor(() => {
      expect(commits).toBeGreaterThan(beforeVariableCommitCount);
    });
    fireEvent.click(screen.getByRole('button', { name: 'read sets' }));
    expect(latestSets).not.toBe(firstSets);
    expect(latestSets?.get('set')?.variables.size).toBe(1);
  });

  it('returns frozen selector fallbacks and runtime-readonly entity maps', async () => {
    await renderWithDoc(<SelectorHarness />, {
      setup: (workspace) => {
        workspace.variableStore.addVariableMode({
          id: 'mode',
          name: 'Mode',
          group: 'Group',
          selectedSets: [],
        });
        workspace.variableStore.addVariableCollection({
          id: 'collection',
          name: 'Collection',
          modeIds: ['mode'],
        });
      },
    });
    expect(screen.getByTestId('at-path-frozen').textContent).toBe('true');
    expect(screen.getByTestId('by-id-frozen').textContent).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'mutate modes' }));
    fireEvent.click(screen.getByRole('button', { name: 'mutate collections' }));
    expect(screen.getByTestId('modes-mutation').textContent).toBe('threw');
    expect(screen.getByTestId('collections-mutation').textContent).toBe('threw');
  });
});
