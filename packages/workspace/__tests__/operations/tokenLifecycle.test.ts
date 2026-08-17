import { describe, expect, it } from 'vitest';
import {
  createToken,
  WorkspaceActionRunner,
} from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';

describe('Token lifecycle', () => {
  it('opens a new document without creating a Token Set', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'token-lifecycle-empty',
    });

    expect(doc.tokenStore.getSets().size).toBe(0);
    expect(doc.undo.undoStackLength).toBe(0);
  });

  it('creates the first Token and lazy Global Set in one undoable action', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'token-lifecycle-first-token',
    });
    const runner = new WorkspaceActionRunner(doc, {
      ownerId: 'token-lifecycle-test',
    });

    const command = await runner.run('Create Token', (mutation) =>
      createToken(mutation, {
        selectedSetId: null,
        tokenId: 'token-card-size',
        path: 'card.size',
        token: {
          name: 'card.size',
          type: 'sizing',
          value: { type: 'sizing', source: '4rem' },
        },
      }),
    );

    expect(command).toMatchObject({
      ok: true,
      value: {
        createdSet: true,
        tokenId: 'token-card-size',
      },
    });
    if (!command.ok) throw new Error(command.error.message);
    if (!command.value.ok) throw new Error(command.value.error.code);
    const setId = command.value.setId;
    expect(doc.tokenStore.getSet(setId)?.name).toBe('Global');
    expect(doc.tokenStore.getTokenAtPath(setId, 'card.size')).toEqual({
      kind: 'Found',
      setId,
      path: 'card.size',
      tokenId: 'token-card-size',
    });
    expect(doc.undo.undoStackLength).toBe(1);

    await doc.undo.undoAsync();
    expect(doc.tokenStore.getSets().size).toBe(0);

    await doc.undo.redoAsync();
    expect(doc.tokenStore.getSetOrder()).toEqual([setId]);
    expect(doc.tokenStore.getTokenAtPath(setId, 'card.size').kind).toBe(
      'Found',
    );
  });

  it('reuses a manual Global Set and undo removes only the Token', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'token-lifecycle-manual-global',
    });
    const runner = new WorkspaceActionRunner(doc, {
      ownerId: 'token-lifecycle-test',
    });
    const manualSet = await runner.run('Create Global', (mutation) =>
      mutation.tokens().addSet({
        id: 'manual-global',
        name: 'Global',
        tokens: {},
      }),
    );
    expect(manualSet.ok).toBe(true);
    const baselineDepth = doc.undo.undoStackLength;

    const command = await runner.run('Create Token', (mutation) =>
      createToken(mutation, {
        selectedSetId: null,
        tokenId: 'token-manual-global',
        path: 'color.brand',
        token: {
          name: 'color.brand',
          type: 'color',
          value: { type: 'color', source: '#ff0000ff' },
        },
      }),
    );

    expect(command).toMatchObject({
      ok: true,
      value: {
        setId: 'manual-global',
        tokenId: 'token-manual-global',
        createdSet: false,
      },
    });
    expect(doc.tokenStore.getSets().size).toBe(1);
    expect(doc.undo.undoStackLength).toBe(baselineDepth + 1);

    await doc.undo.undoAsync();
    expect(doc.tokenStore.getSet('manual-global')?.name).toBe('Global');
    expect(
      doc.tokenStore.getTokenAtPath('manual-global', 'color.brand').kind,
    ).toBe('Missing');
  });

  it('is state-idempotent when the same first Token command is retried', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'token-lifecycle-idempotent-retry',
    });
    const runner = new WorkspaceActionRunner(doc, {
      ownerId: 'token-lifecycle-test',
    });
    const input = {
      selectedSetId: null,
      tokenId: 'token-retry',
      path: 'retry.path',
      token: {
        name: 'retry.path',
        type: 'fontFamily' as const,
        value: { type: 'fontFamily' as const, source: 'stable' },
      },
    };

    const first = await runner.run('Create Token', (mutation) =>
      createToken(mutation, input),
    );
    const retried = await runner.run('Create Token', (mutation) =>
      createToken(mutation, input),
    );

    expect(first.ok && first.value).toMatchObject({
      ok: true,
      createdSet: true,
    });
    expect(retried.ok && retried.value).toMatchObject({
      ok: true,
      createdSet: false,
    });
    const [set] = [...doc.tokenStore.getSets().values()];
    expect(doc.tokenStore.getSets().size).toBe(1);
    expect(set?.name).toBe('Global');
    expect(set?.tokens.size).toBe(1);
  });

  it('fails closed when the selected Set is stale', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'token-lifecycle-stale-set',
    });
    const runner = new WorkspaceActionRunner(doc, {
      ownerId: 'token-lifecycle-test',
    });

    const command = await runner.run('Create Token', (mutation) =>
      createToken(mutation, {
        selectedSetId: 'missing-set',
        tokenId: 'token-stale-set',
        path: 'stale.path',
        token: {
          name: 'stale.path',
          type: 'number',
          value: { type: 'number', source: '1' },
        },
      }),
    );

    expect(command).toMatchObject({
      ok: true,
      value: {
        ok: false,
        error: { code: 'missing-set', setId: 'missing-set' },
      },
    });
    expect(doc.tokenStore.getSets().size).toBe(0);
    expect(doc.undo.undoStackLength).toBe(0);
  });
});
