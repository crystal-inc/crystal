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
  id, type: 'rect', pageId: 'p', parentId, attrs: { x: 0, y: 0, w: 10, h: 10 }, text: null,
});

describe('write scope', () => {
  it('recognizes the root and descendants, including unknown and cyclic chains', () => {
    expect(isWithinScope('frame', 'frame', parentOf)).toBe(true);
    expect(isWithinScope('title', 'frame', parentOf)).toBe(true);
    expect(isWithinScope('sibling', 'frame', parentOf)).toBe(false);
    expect(isWithinScope('unknown', 'frame', parentOf)).toBe(false);
    expect(isWithinScope('a', 'frame', (id) => id === 'a' ? 'b' : 'a')).toBe(false);
  });

  it.each<[string, CrystalPatchOp, boolean]>([
    ['add under the frame', { op: 'add', node: node('n', 'frame'), index: 0 }, true],
    ['add deep inside', { op: 'add', node: node('n', 'card'), index: 0 }, true],
    ['add beside the frame', { op: 'add', node: node('n', 'screen'), index: 0 }, false],
    ['add a page root', { op: 'add', node: node('n', null), index: 0 }, false],
    ['set the frame', { op: 'set', id: 'frame', attrs: { h: 900 }, unset: [] }, true],
    ['set inside', { op: 'set', id: 'card', attrs: { x: 4 }, unset: [] }, true],
    ['set outside', { op: 'set', id: 'sibling', attrs: { x: 4 }, unset: [] }, false],
    ['text inside', { op: 'text', id: 'title', doc: emptyTextDoc() }, true],
    ['remove inside', { op: 'remove', id: 'card' }, true],
    ['remove the frame', { op: 'remove', id: 'frame' }, false],
    ['move within', { op: 'move', id: 'title', pageId: 'p', parentId: 'frame', index: 0 }, true],
    ['move out', { op: 'move', id: 'title', pageId: 'p', parentId: 'screen', index: 0 }, false],
    ['move in', { op: 'move', id: 'sibling', pageId: 'p', parentId: 'frame', index: 0 }, false],
    ['move root', { op: 'move', id: 'frame', pageId: 'p', parentId: 'card', index: 0 }, false],
    ['reorder inside', { op: 'reorder', pageId: 'p', parentId: 'frame', order: ['card'] }, true],
    ['reorder page roots', { op: 'reorder', pageId: 'p', parentId: null, order: ['screen'] }, false],
    ['add page', { op: 'page', action: 'add', id: 'p2', name: 'Two', index: 1 }, false],
    ['remove token', { op: 'token', action: 'remove', setId: 's', path: 'a' }, false],
    ['update token set', { op: 'tokenSet', action: 'update', id: 's', name: 'S' }, false],
    ['themes', { op: 'themes', groups: [] }, false],
    ['base font', { op: 'baseFontSize', value: 16 }, false],
  ])('%s', (_label, op, allowed) => {
    expect(writeScopeAllows(op, 'frame', parentOf)).toBe(allowed);
  });
});
