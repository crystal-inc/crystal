import { describe, expect, it } from 'vitest';
import type { CrystalPatchOp } from '../../src/diff/patch';
import { isWithinScope, writeScopeAllows } from '../../src/diff/writeScope';
import type { CrystalNode } from '../../src/model/types';
import { emptyTextDoc } from '../../src/text/richText';

const parents = new Map<string, string | null>([
  ['screen', null],
  ['frame', 'screen'],
  ['card', 'frame'],
  ['title', 'card'],
  ['sibling', 'screen'],
]);
const parentOf = (id: string): string | null | undefined => parents.get(id);
const node = (id: string, parentId: string | null): CrystalNode => ({
  id,
  type: 'rect',
  pageId: 'p',
  parentId,
  attrs: { x: 0, y: 0, w: 10, h: 10 },
  text: null,
});

describe('write scope', () => {
  it('adds to any Token Set, changes only a granted one, and checks live existence', () => {
    const tokenScope = {
      grants: [{ id: 'brand' }],
      hasSet: (id: string) => id === 'brand',
      hasToken: (id: string, path: string) =>
        id === 'brand' && path === 'existing',
    };
    const token = (setId: string, path: string): CrystalPatchOp => ({
      op: 'token',
      action: 'set',
      setId,
      token: { path, type: 'spacing', value: { type: 'spacing', source: '8' } },
    });
    expect(
      writeScopeAllows(token('brand', 'new'), [], parentOf, tokenScope),
    ).toBe(true);
    expect(
      writeScopeAllows(token('brand', 'existing'), [], parentOf, tokenScope),
    ).toBe(false);
    expect(
      writeScopeAllows(token('other', 'new'), [], parentOf, tokenScope),
    ).toBe(true);
    expect(
      writeScopeAllows(
        { op: 'token', action: 'remove', setId: 'other', path: 'existing' },
        [],
        parentOf,
        tokenScope,
      ),
    ).toBe(false);
    expect(writeScopeAllows(token('brand', 'new'), [], parentOf)).toBe(false);
    const changes = {
      ...tokenScope,
      grants: [{ id: 'brand', allowChanges: true }],
    };
    expect(
      writeScopeAllows(token('brand', 'existing'), [], parentOf, changes),
    ).toBe(true);
    expect(
      writeScopeAllows(
        { op: 'token', action: 'remove', setId: 'brand', path: 'existing' },
        [],
        parentOf,
        changes,
      ),
    ).toBe(true);
    expect(
      writeScopeAllows(
        { op: 'tokenSet', action: 'update', id: 'brand', name: 'Renamed' },
        [],
        parentOf,
        changes,
      ),
    ).toBe(true);
    expect(
      writeScopeAllows({ op: 'themes', groups: [] }, [], parentOf, changes),
    ).toBe(false);
    expect(
      writeScopeAllows(
        { op: 'baseFontSize', value: 32 },
        [],
        parentOf,
        changes,
      ),
    ).toBe(false);
    expect(
      writeScopeAllows(
        { op: 'tokenSet', action: 'reorder', order: ['brand'] },
        [],
        parentOf,
        changes,
      ),
    ).toBe(false);
    expect(
      writeScopeAllows(
        {
          op: 'tokenSet',
          action: 'add',
          set: { id: 'brand', name: 'Brand', status: 'enabled', tokens: [] },
          index: 0,
        },
        [],
        parentOf,
        changes,
      ),
    ).toBe(false);
    expect(
      writeScopeAllows(
        {
          op: 'tokenSet',
          action: 'add',
          set: { id: 'new', name: 'New', status: 'enabled', tokens: [] },
          index: 0,
        },
        [],
        parentOf,
        { ...tokenScope, grants: [] },
      ),
    ).toBe(true);
  });

  it('unites frame scopes while protecting every assigned root, including nested roots', () => {
    const roots = ['frame', 'card', 'sibling'];
    expect(
      writeScopeAllows(
        { op: 'move', id: 'title', pageId: 'p', parentId: 'sibling', index: 0 },
        roots,
        parentOf,
      ),
    ).toBe(true);
    expect(
      writeScopeAllows(
        { op: 'set', id: 'sibling', attrs: { name: 'New', w: 200 }, unset: [] },
        roots,
        parentOf,
      ),
    ).toBe(true);
    for (const id of roots) {
      expect(writeScopeAllows({ op: 'remove', id }, roots, parentOf)).toBe(
        false,
      );
      expect(
        writeScopeAllows(
          { op: 'move', id, pageId: 'p', parentId: 'frame', index: 0 },
          roots,
          parentOf,
        ),
      ).toBe(false);
      expect(
        writeScopeAllows(
          { op: 'set', id, attrs: { x: 12 }, unset: [] },
          roots,
          parentOf,
        ),
      ).toBe(false);
    }
    // Removing or moving a root's ancestor would also remove or move that assigned root.
    expect(
      writeScopeAllows(
        { op: 'remove', id: 'frame' },
        ['screen', 'card'],
        parentOf,
      ),
    ).toBe(false);
    expect(
      writeScopeAllows(
        { op: 'move', id: 'frame', pageId: 'p', parentId: 'sibling', index: 0 },
        ['screen', 'card'],
        parentOf,
      ),
    ).toBe(false);
    expect(
      writeScopeAllows(
        { op: 'set', id: 'screen', attrs: { w: 200 }, unset: [] },
        roots,
        parentOf,
      ),
    ).toBe(false);
    expect(
      writeScopeAllows(
        { op: 'set', id: 'frame', attrs: { w: 200 }, unset: [] },
        [],
        parentOf,
      ),
    ).toBe(false);
  });

  it('recognizes the root and descendants, including unknown and cyclic chains', () => {
    expect(isWithinScope('frame', 'frame', parentOf)).toBe(true);
    expect(isWithinScope('title', 'frame', parentOf)).toBe(true);
    expect(isWithinScope('12000', '0', (id) => String(Number(id) - 1))).toBe(
      true,
    );
    expect(isWithinScope('sibling', 'frame', parentOf)).toBe(false);
    expect(isWithinScope('unknown', 'frame', parentOf)).toBe(false);
    expect(isWithinScope('a', 'frame', (id) => (id === 'a' ? 'b' : 'a'))).toBe(
      false,
    );
  });

  it('applies the granted frame boundary across operation kinds', () => {
    const operations: Array<[string, CrystalPatchOp, boolean]> = [
      [
        'add under the frame',
        { op: 'add', node: node('n', 'frame'), index: 0 },
        true,
      ],
      [
        'add deep inside',
        { op: 'add', node: node('n', 'card'), index: 0 },
        true,
      ],
      [
        'add beside the frame',
        { op: 'add', node: node('n', 'screen'), index: 0 },
        false,
      ],
      [
        'add a page root',
        { op: 'add', node: node('n', null), index: 0 },
        false,
      ],
      [
        'set the frame',
        { op: 'set', id: 'frame', attrs: { h: 900 }, unset: [] },
        true,
      ],
      [
        'move the frame horizontally',
        { op: 'set', id: 'frame', attrs: { x: 0 }, unset: [] },
        false,
      ],
      [
        'move the frame vertically',
        { op: 'set', id: 'frame', attrs: { y: 0 }, unset: [] },
        false,
      ],
      [
        'unset the frame position',
        { op: 'set', id: 'frame', attrs: {}, unset: ['x'] },
        false,
      ],
      [
        'set inside',
        { op: 'set', id: 'card', attrs: { x: 4 }, unset: [] },
        true,
      ],
      [
        'set outside',
        { op: 'set', id: 'sibling', attrs: { x: 4 }, unset: [] },
        false,
      ],
      ['text inside', { op: 'text', id: 'title', doc: emptyTextDoc() }, true],
      ['remove inside', { op: 'remove', id: 'card' }, true],
      ['remove the frame', { op: 'remove', id: 'frame' }, false],
      [
        'move within',
        { op: 'move', id: 'title', pageId: 'p', parentId: 'frame', index: 0 },
        true,
      ],
      [
        'move out',
        { op: 'move', id: 'title', pageId: 'p', parentId: 'screen', index: 0 },
        false,
      ],
      [
        'move in',
        { op: 'move', id: 'sibling', pageId: 'p', parentId: 'frame', index: 0 },
        false,
      ],
      [
        'move root',
        { op: 'move', id: 'frame', pageId: 'p', parentId: 'card', index: 0 },
        false,
      ],
      [
        'reorder inside',
        { op: 'reorder', pageId: 'p', parentId: 'frame', order: ['card'] },
        true,
      ],
      [
        'reorder page roots',
        { op: 'reorder', pageId: 'p', parentId: null, order: ['screen'] },
        false,
      ],
      [
        'add page',
        { op: 'page', action: 'add', id: 'p2', name: 'Two', index: 1 },
        false,
      ],
      [
        'remove token',
        { op: 'token', action: 'remove', setId: 's', path: 'a' },
        false,
      ],
      [
        'update token set',
        { op: 'tokenSet', action: 'update', id: 's', name: 'S' },
        false,
      ],
      ['themes', { op: 'themes', groups: [] }, false],
      ['base font', { op: 'baseFontSize', value: 16 }, false],
    ];
    for (const [label, operation, allowed] of operations) {
      expect(writeScopeAllows(operation, 'frame', parentOf), label).toBe(
        allowed,
      );
    }
  });

  it('allows a scoped writer to add a new program only, and only when it can ask what exists', () => {
    const definition = {
      id: 'p',
      name: 'P',
      role: 'fill' as const,
      source: 'half4 main(float2 p) { return half4(1); }',
      inputs: [],
    };
    const scope = {
      grants: [],
      hasSet: () => false,
      hasToken: () => false,
      hasProgram: (id: string) => id === 'existing',
    };
    const program = (action: 'add' | 'update', id: string): CrystalPatchOp => ({
      op: 'program',
      action,
      id,
      definition: { ...definition, id },
    });
    expect(
      writeScopeAllows(program('add', 'p'), ['frame'], parentOf, scope),
    ).toBe(true);
    expect(
      writeScopeAllows(program('add', 'existing'), ['frame'], parentOf, scope),
    ).toBe(false);
    expect(
      writeScopeAllows(
        program('update', 'existing'),
        ['frame'],
        parentOf,
        scope,
      ),
    ).toBe(false);
    expect(
      writeScopeAllows(
        { op: 'program', action: 'remove', id: 'existing' },
        ['frame'],
        parentOf,
        scope,
      ),
    ).toBe(false);
    // A scope that cannot answer whether a program exists refuses every program op.
    expect(
      writeScopeAllows(program('add', 'p'), ['frame'], parentOf, {
        grants: [],
        hasSet: () => false,
        hasToken: () => false,
      }),
    ).toBe(false);
    expect(writeScopeAllows(program('add', 'p'), ['frame'], parentOf)).toBe(
      false,
    );
  });
});
