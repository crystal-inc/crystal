/**
 * The canonical duplicate-Token-Set command.
 *
 * Token Set CRUD runs on ONE set of Store commands shared by both surfaces. Duplicating a Set had no command at all: each surface cloned the
 * record inline, which kept every Token's LIVE identity and made `addSet`
 * reject the whole thing — so duplicating any non-empty Set silently failed.
 */
import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import { parseTokenId, type Token } from '@repo/engine/tokens';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import { duplicateTokenSet } from '../../src/operations/tokenSets';

const brand: Token = {
  name: 'color.brand',
  path: 'color.brand',
  type: 'color',
  value: { type: 'color', source: '#ff0000ff' },
  description: 'The brand colour',
} as Token;

const gap: Token = {
  name: 'space.gap',
  path: 'space.gap',
  type: 'spacing',
  value: { type: 'spacing', source: '8' },
} as Token;

async function seededDoc(workspaceId: string) {
  const doc = await WorkspaceTesting.open({ workspaceId });
  doc.tokenStore.addSet({
    id: 'core',
    name: 'core',
    tokens: {
      [parseTokenId('token-brand')]: {
        ...brand,
        id: parseTokenId('token-brand'),
        setId: 'core',
      },
      [parseTokenId('token-gap')]: {
        ...gap,
        id: parseTokenId('token-gap'),
        setId: 'core',
      },
    },
  });
  return doc;
}

describe('duplicateTokenSet', () => {
  it('duplicates contents and status under fresh identities, orders the copy, and undoes it', async () => {
    const doc = await seededDoc('duplicate-set-non-empty');
    try {
      doc.tokenStore.addSet({ id: 'brandish', name: 'brand', tokens: {} });
      doc.tokenStore.setTokenSetStatus('core', 'disabled');
      const runner = new WorkspaceActionRunner(doc);
      const beforeUndo = doc.undo.undoStackLength;

      const outcome = await runner.run('Duplicate Token Set', (mutation) =>
        duplicateTokenSet(doc, mutation, 'core'),
      );
      if (!outcome.ok) throw outcome.error.cause;
      const result = outcome.value;
      if (!result.ok) throw new Error(`refused: ${result.reason}`);

      const copy = doc.tokenStore.getSet(result.setId);
      expect(copy).toBeTruthy();
      expect(copy?.name).toBe('core copy');

      const copied = [...(copy?.tokens.values() ?? [])];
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
      const source = doc.tokenStore.getSet('core');
      expect([...(source?.tokens.keys() ?? [])].sort()).toEqual([
        'token-brand',
        'token-gap',
      ]);
      expect(doc.tokenStore.getManualTokenSetStatus(result.setId)).toBe(
        'disabled',
      );
      expect(doc.tokenStore.getSetOrder()).toEqual([
        'core',
        'brandish',
        result.setId,
      ]);
      expect(doc.undo.undoStackLength).toBe(beforeUndo + 1);

      await doc.undo.undoAsync();
      expect(doc.tokenStore.getSet(result.setId)).toBeUndefined();
      expect(doc.tokenStore.getSetOrder()).toEqual(['core', 'brandish']);

      doc.tokenStore.addSet({ id: 'taken', name: 'core copy', tokens: {} });
      const collision = await runner.run('Duplicate Token Set', (mutation) =>
        duplicateTokenSet(doc, mutation, 'core'),
      );
      if (!collision.ok) throw collision.error.cause;
      if (!collision.value.ok)
        throw new Error(`refused: ${collision.value.reason}`);
      expect(doc.tokenStore.getSet(collision.value.setId)?.name).toBe(
        'core copy 2',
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
    const local = await WorkspaceTesting.open({
      workspaceId: 'duplicate-set-conflict-a',
    });
    const peer = await WorkspaceTesting.open({
      workspaceId: 'duplicate-set-conflict-b',
    });
    try {
      local.tokenStore.addSet({ id: 'core', name: 'core', tokens: {} });
      Y.applyUpdate(peer.ydoc, Y.encodeStateAsUpdate(local.ydoc));

      // Two peers author the same path under different identities, then sync.
      local.tokenStore.setToken('core', parseTokenId('mine'), {
        ...brand,
        id: parseTokenId('mine'),
        path: 'color.brand',
        setId: 'core',
      });
      peer.tokenStore.setToken('core', parseTokenId('theirs'), {
        ...brand,
        id: parseTokenId('theirs'),
        path: 'color.brand',
        setId: 'core',
      });
      Y.applyUpdate(local.ydoc, Y.encodeStateAsUpdate(peer.ydoc));
      expect(local.tokenStore.getSet('core')?.tokens.size).toBe(2);

      const outcome = await new WorkspaceActionRunner(local).run(
        'Duplicate Token Set',
        (mutation) => duplicateTokenSet(local, mutation, 'core'),
      );
      if (!outcome.ok) throw outcome.error.cause;

      expect(outcome.value).toMatchObject({
        ok: false,
        reason: 'CopyRefused',
        cause: { ok: false, reason: 'TokenNameConflict' },
      });
      expect(local.tokenStore.getSetOrder()).toEqual(['core']);
    } finally {
      await peer.destroy();
      await local.destroy();
    }
  });

  /**
   * Duplicating a Set must not disturb the Token Theme selection.
   *
   * Clearing active Token Themes is correct for a MANUAL status change — the
   * point of one is that the document stops deriving statuses from a Token
   * Theme. A duplicate is not that: it creates a Set nobody has selected into
   * any Token Theme, so the user's Token Theme context has to survive it
   * untouched.
   */
  it('keeps the active Theme when a Set is duplicated', async () => {
    const doc = await seededDoc('duplicate-set-keeps-theme');
    try {
      doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      doc.tokenThemeStore.createTokenTheme({
        id: 'dark',
        name: 'Dark',
        groupId: 'scheme',
        sets: [{ setId: 'core', status: 'enabled' }],
      });
      doc.tokenThemeStore.selectTokenTheme('scheme', 'dark');
      expect(doc.tokenThemeStore.getActiveTokenThemes()).toEqual(
        new Map([['scheme', 'dark']]),
      );

      const outcome = await new WorkspaceActionRunner(doc).run(
        'Duplicate Token Set',
        (mutation) => duplicateTokenSet(doc, mutation, 'core'),
      );
      if (!outcome.ok) throw outcome.error.cause;
      if (!outcome.value.ok)
        throw new Error(`refused: ${outcome.value.reason}`);

      expect(doc.tokenThemeStore.getActiveTokenThemes()).toEqual(
        new Map([['scheme', 'dark']]),
      );
      // The Token Theme still decides which Sets the document reads, and it
      // never mentioned the copy — so the copy is inert until someone adds it.
      expect(doc.tokenStore.getTokenSetStatus('core')).toBe('enabled');
      expect(doc.tokenStore.getTokenSetStatus(outcome.value.setId)).toBe(
        'disabled',
      );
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
      expect(doc.tokenStore.getSetOrder()).toEqual(['core']);
      expect(doc.undo.undoStackLength).toBe(beforeUndo);
    } finally {
      await doc.destroy();
    }
  });
});
