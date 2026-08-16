/**
 * The canonical duplicate-Token-Set command.
 *
 * Token Set CRUD runs on ONE set of Store commands shared by both surfaces. Duplicating a Set had no command at all: each surface cloned the
 * record inline, which kept every Token's LIVE identity and made `addSet`
 * reject the whole thing — so duplicating any non-empty Set silently failed.
 */
import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import { parseVariableId, type Variable } from '@repo/engine/variables';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import {
  duplicateTokenSet,
  setManualTokenSetStatus,
} from '../../src/operations/tokenSets';

const brand: Variable = {
  name: 'color.brand',
  path: 'color.brand',
  type: 'color',
  value: { type: 'color', source: '#ff0000ff' },
  description: 'The brand colour',
} as Variable;

const gap: Variable = {
  name: 'space.gap',
  path: 'space.gap',
  type: 'spacing',
  value: { type: 'spacing', source: '8' },
} as Variable;

async function seededDoc(workspaceId: string) {
  const doc = await WorkspaceTesting.open({ workspaceId });
  doc.variableStore.addSet({
    id: 'core',
    name: 'core',
    variables: {
      [parseVariableId('token-brand')]: {
        ...brand,
        id: parseVariableId('token-brand'),
        setId: 'core',
      },
      [parseVariableId('token-gap')]: {
        ...gap,
        id: parseVariableId('token-gap'),
        setId: 'core',
      },
    },
  });
  return doc;
}

describe('duplicateTokenSet', () => {
  it('copies every Token of a non-empty Set under fresh identities', async () => {
    const doc = await seededDoc('duplicate-set-non-empty');
    try {
      const runner = new WorkspaceActionRunner(doc);

      const outcome = await runner.run('Duplicate Token Set', (mutation) =>
        duplicateTokenSet(doc, mutation, 'core'),
      );
      if (!outcome.ok) throw outcome.error.cause;
      const result = outcome.value;
      if (!result.ok) throw new Error(`refused: ${result.reason}`);

      const copy = doc.variableStore.getSet(result.setId);
      expect(copy).toBeTruthy();
      expect(copy?.name).toBe('core copy');

      const copied = [...(copy?.variables.values() ?? [])];
      expect(copied.map((token) => token.path).sort()).toEqual([
        'color.brand',
        'space.gap',
      ]);
      // Fresh identity, in the new Set — the defect this command replaces kept
      // the live id and `setId`, which `addSet` rejects outright.
      for (const token of copied) {
        expect(token.setId).toBe(result.setId);
        expect(['token-brand', 'token-gap']).not.toContain(token.id);
      }
      // Value, type and description travel with the copy.
      const copiedBrand = copied.find((token) => token.path === 'color.brand');
      expect(copiedBrand?.type).toBe('color');
      expect(copiedBrand?.value).toEqual({
        type: 'color',
        source: '#ff0000ff',
      });
      expect(copiedBrand?.description).toBe('The brand colour');

      // The source Set is untouched.
      const source = doc.variableStore.getSet('core');
      expect([...(source?.variables.keys() ?? [])].sort()).toEqual([
        'token-brand',
        'token-gap',
      ]);
    } finally {
      await doc.destroy();
    }
  });

  it('lands the copy at the end of the cascade as ONE undo entry', async () => {
    const doc = await seededDoc('duplicate-set-order');
    try {
      doc.variableStore.addSet({ id: 'brandish', name: 'brand', variables: {} });
      const runner = new WorkspaceActionRunner(doc);
      const beforeUndo = doc.undo.undoStackLength;

      const outcome = await runner.run('Duplicate Token Set', (mutation) =>
        duplicateTokenSet(doc, mutation, 'core'),
      );
      if (!outcome.ok) throw outcome.error.cause;
      const result = outcome.value;
      if (!result.ok) throw new Error(`refused: ${result.reason}`);

      expect(doc.variableStore.getSetOrder()).toEqual([
        'core',
        'brandish',
        result.setId,
      ]);
      expect(doc.undo.undoStackLength).toBe(beforeUndo + 1);

      await doc.undo.undoAsync();
      expect(doc.variableStore.getSet(result.setId)).toBeUndefined();
      expect(doc.variableStore.getSetOrder()).toEqual(['core', 'brandish']);
    } finally {
      await doc.destroy();
    }
  });

  it('gives the copy an unused name when the obvious one is taken', async () => {
    const doc = await seededDoc('duplicate-set-name-taken');
    try {
      doc.variableStore.addSet({ id: 'taken', name: 'core copy', variables: {} });
      const runner = new WorkspaceActionRunner(doc);

      const outcome = await runner.run('Duplicate Token Set', (mutation) =>
        duplicateTokenSet(doc, mutation, 'core'),
      );
      if (!outcome.ok) throw outcome.error.cause;
      const result = outcome.value;
      if (!result.ok) throw new Error(`refused: ${result.reason}`);

      expect(doc.variableStore.getSet(result.setId)?.name).toBe('core copy 2');
    } finally {
      await doc.destroy();
    }
  });

  /**
   * A duplicate of a Set the document is not currently reading must not start
   * participating in the cascade on its own — otherwise duplicating a disabled
   * Set silently re-enables its Tokens under a second name.
   */
  it('carries the source Set’s manual status onto the copy', async () => {
    const doc = await seededDoc('duplicate-set-status');
    try {
      doc.variableStore.setTokenSetStatus('core', 'disabled');
      const runner = new WorkspaceActionRunner(doc);

      const outcome = await runner.run('Duplicate Token Set', (mutation) =>
        duplicateTokenSet(doc, mutation, 'core'),
      );
      if (!outcome.ok) throw outcome.error.cause;
      const result = outcome.value;
      if (!result.ok) throw new Error(`refused: ${result.reason}`);

      expect(doc.variableStore.getManualTokenSetStatus(result.setId)).toBe(
        'disabled',
      );
    } finally {
      await doc.destroy();
    }
  });

  /**
   * A Set whose Tokens merged onto one path cannot be copied — the copy would
   * be a second, equally conflicted Set. The refusal has to say so and carry
   * the Store's own answer, not claim the source is missing.
   */
  it('refuses to copy a Set two peers merged onto one path', async () => {
    const local = await WorkspaceTesting.open({ workspaceId: 'duplicate-set-conflict-a' });
    const peer = await WorkspaceTesting.open({ workspaceId: 'duplicate-set-conflict-b' });
    try {
      local.variableStore.addSet({ id: 'core', name: 'core', variables: {} });
      Y.applyUpdate(peer.ydoc, Y.encodeStateAsUpdate(local.ydoc));

      // Two peers author the same path under different identities, then sync.
      local.variableStore.setVariable('core', parseVariableId('mine'), {
        ...brand,
        id: parseVariableId('mine'),
        path: 'color.brand',
        setId: 'core',
      });
      peer.variableStore.setVariable('core', parseVariableId('theirs'), {
        ...brand,
        id: parseVariableId('theirs'),
        path: 'color.brand',
        setId: 'core',
      });
      Y.applyUpdate(local.ydoc, Y.encodeStateAsUpdate(peer.ydoc));
      expect(local.variableStore.getSet('core')?.variables.size).toBe(2);

      const outcome = await new WorkspaceActionRunner(local).run(
        'Duplicate Token Set',
        (mutation) => duplicateTokenSet(local, mutation, 'core'),
      );
      if (!outcome.ok) throw outcome.error.cause;

      expect(outcome.value).toMatchObject({
        ok: false,
        reason: 'CopyRefused',
        cause: { ok: false, reason: 'VariableNameConflict' },
      });
      expect(local.variableStore.getSetOrder()).toEqual(['core']);
    } finally {
      await peer.destroy();
      await local.destroy();
    }
  });

  /**
   * Duplicating a Set must not disturb the Theme selection.
   *
   * Clearing active Themes is correct for a MANUAL status change — the point of
   * one is that the document stops deriving statuses from a Theme. A duplicate
   * is not that: it creates a Set nobody has selected into any Theme, so the
   * user's Theme context has to survive it untouched.
   */
  it('keeps the active Theme when a Set is duplicated', async () => {
    const doc = await seededDoc('duplicate-set-keeps-theme');
    try {
      doc.themeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      doc.themeStore.createTheme({
        id: 'dark',
        name: 'Dark',
        groupId: 'scheme',
        sets: [{ setId: 'core', status: 'enabled' }],
      });
      doc.themeStore.selectTheme('scheme', 'dark');
      expect(doc.themeStore.getActiveThemes()).toEqual(
        new Map([['scheme', 'dark']]),
      );

      const outcome = await new WorkspaceActionRunner(doc).run(
        'Duplicate Token Set',
        (mutation) => duplicateTokenSet(doc, mutation, 'core'),
      );
      if (!outcome.ok) throw outcome.error.cause;
      if (!outcome.value.ok) throw new Error(`refused: ${outcome.value.reason}`);

      expect(doc.themeStore.getActiveThemes()).toEqual(
        new Map([['scheme', 'dark']]),
      );
      // The Theme still decides which Sets the document reads, and it never
      // mentioned the copy — so the copy is inert until someone adds it.
      expect(doc.variableStore.getTokenSetStatus('core')).toBe('enabled');
      expect(doc.variableStore.getTokenSetStatus(outcome.value.setId)).toBe(
        'disabled',
      );
    } finally {
      await doc.destroy();
    }
  });

  /**
   * The other half of the same rule: a MANUAL status change still clears the
   * active Themes. Fixing the duplicate must not disarm the path the clearing
   * exists for.
   */
  it('still clears the active Theme when a status is set by hand', async () => {
    const doc = await seededDoc('manual-status-still-clears');
    try {
      doc.themeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      doc.themeStore.createTheme({
        id: 'dark',
        name: 'Dark',
        groupId: 'scheme',
        sets: [{ setId: 'core', status: 'enabled' }],
      });
      doc.themeStore.selectTheme('scheme', 'dark');

      const outcome = await new WorkspaceActionRunner(doc).run(
        'Set manual status',
        (mutation) =>
          setManualTokenSetStatus(doc, mutation, 'core', 'reference-only'),
      );
      if (!outcome.ok) throw outcome.error.cause;

      expect(doc.themeStore.getActiveThemes()).toEqual(new Map());
      expect(doc.variableStore.getTokenSetStatus('core')).toBe('reference-only');
    } finally {
      await doc.destroy();
    }
  });

  it('refuses a Set that is not there, structurally and without writing', async () => {
    const doc = await seededDoc('duplicate-set-missing');
    try {
      const runner = new WorkspaceActionRunner(doc);
      const beforeUndo = doc.undo.undoStackLength;

      const outcome = await runner.run('Duplicate Token Set', (mutation) =>
        duplicateTokenSet(doc, mutation, 'nope'),
      );
      if (!outcome.ok) throw outcome.error.cause;

      expect(outcome.value).toMatchObject({
        ok: false,
        reason: 'MissingSet',
        ids: ['nope'],
      });
      expect(doc.variableStore.getSetOrder()).toEqual(['core']);
      expect(doc.undo.undoStackLength).toBe(beforeUndo);
    } finally {
      await doc.destroy();
    }
  });
});
