import { describe, expect, it } from 'vitest';
import {
  emptyDocument,
  parse,
  withNode,
  type CrystalDocument,
} from '@repo/crystal-format';
import { node, rowDocument } from '../_fixtures';
import { buildInsertRequest } from '@/features/canvas-autocomplete/window/buildInsertRequest';
import {
  buildEditRequest,
  CURSOR_MARKER,
} from '@/features/canvas-autocomplete/window/buildEditRequest';
import {
  composeEditText,
  composeInsertText,
} from '@/features/canvas-autocomplete/window/composeCandidateText';
import {
  validateCompletion,
} from '@/features/canvas-autocomplete/validation/validateCompletion';
import { componentPatchFor } from '@/features/canvas-autocomplete/preview/patchPreview';

const insert = () =>
  buildInsertRequest(rowDocument(), {
    pageId: 'p1',
    focusIds: ['c'],
    maxChars: 100_000,
  })!;
const edit = () =>
  buildEditRequest(rowDocument(), {
    pageId: 'p1',
    focusIds: ['a'],
    editHistory: [],
    cursorAfterId: 'a',
    maxChars: 100_000,
  })!;
const rect = (id: string, x: number, extra = '') =>
  `    <Rect id="${id}" name="${id}" x={${x}} y={0} w={100} h={80}${extra} />\n`;

describe('validateCompletion — insert', () => {
  it('accepts only the exact gap following the selected sibling', () => {
    const request = buildInsertRequest(rowDocument(), {
      pageId: 'p1',
      focusIds: ['b'],
      maxChars: 100_000,
    })!;
    const candidateText = composeInsertText(request, rect('d', 360));
    const input = {
      shape: 'insert' as const,
      window: request.window,
      authored: new Set<string>(),
      parentId: request.parentId,
      afterId: request.afterId,
      beforeId: request.beforeId,
    };
    const valid = validateCompletion({ ...input, candidateText });
    expect(valid).toMatchObject({
      kind: 'patch',
      patch: [expect.objectContaining({ op: 'add', index: 2 })],
    });

    const afterSuffix = request.window.printed.replace(
      '      <Rect id="c" name="c" x={240} y={0} w={100} h={80} radius={8} />\n',
      '      <Rect id="c" name="c" x={240} y={0} w={100} h={80} radius={8} />\n' +
        rect('d', 360),
    );
    expect(
      validateCompletion({ ...input, candidateText: afterSuffix }),
    ).toMatchObject({ kind: 'rejected', reason: 'out-of-window' });
  });

  it('accepts one new sibling as a single add op', () => {
    const request = insert();
    const verdict = validateCompletion({
      shape: 'insert',
      window: request.window,
      candidateText: composeInsertText(request, rect('d', 360)),
      authored: new Set(),
    });
    expect(verdict.kind).toBe('patch');
    if (verdict.kind !== 'patch') return;
    expect(verdict.patch.map((op) => op.op)).toEqual(['add']);
    expect(verdict.addedIds).toEqual(['d']);
    expect(verdict.candidateDoc.nodes.get('d')?.parentId).toBe('f1');
  });

  it('accepts several correctly spaced cards and rejects a wrong gap in a clear repeated row', () => {
    const request = insert();
    const input = {
      shape: 'insert' as const,
      window: request.window,
      authored: new Set<string>(),
      parentId: request.parentId,
      afterId: request.afterId,
      beforeId: request.beforeId,
    };
    expect(
      validateCompletion({
        ...input,
        candidateText: composeInsertText(request, rect('d', 430)),
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'collision' });
    const continued = validateCompletion({
      ...input,
      candidateText: composeInsertText(
        request,
        rect('d', 360) + rect('e', 480),
      ),
    });
    expect(continued).toMatchObject({ kind: 'patch', addedIds: ['d', 'e'] });
    if (continued.kind === 'patch') {
      expect(continued.candidateDoc.nodes.has('d')).toBe(true);
      expect(continued.candidateDoc.nodes.has('e')).toBe(true);
    }
    expect(
      validateCompletion({
        ...input,
        candidateText: composeInsertText(
          request,
          rect('d', 360) + rect('e', 505),
        ),
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'collision' });
    expect(
      validateCompletion({
        ...input,
        candidateText: composeInsertText(request, rect('d', 360)),
      }),
    ).toMatchObject({ kind: 'patch', addedIds: ['d'] });
  });

  it('does not suggest a repeated card past a clipping frame boundary', () => {
    const base = rowDocument();
    const frame = base.nodes.get('f1')!;
    const doc = withNode(base, {
      ...frame,
      attrs: { ...frame.attrs, clip: true },
    });
    const request = buildInsertRequest(doc, {
      pageId: 'p1',
      focusIds: ['c'],
      maxChars: 100_000,
    })!;
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: composeInsertText(request, rect('d', 360)),
        authored: new Set(),
        parentId: request.parentId,
        afterId: request.afterId,
        beforeId: request.beforeId,
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'out-of-window' });
  });

  it('keeps complete card subtrees when the model continues a frame row twice', () => {
    let doc: CrystalDocument = {
      ...emptyDocument(),
      pages: [{ id: 'p1', name: 'Home' }],
    };
    for (const [id, x] of [
      ['a', 0],
      ['b', 120],
      ['c', 240],
    ] as const)
      doc = withNode(doc, node(id, 'frame', null, { x, y: 0, w: 100, h: 80 }));
    const request = buildInsertRequest(doc, {
      pageId: 'p1',
      focusIds: ['c'],
      maxChars: 100_000,
    })!;
    const verdict = validateCompletion({
      shape: 'insert',
      window: request.window,
      candidateText: composeInsertText(
        request,
        '  <Frame id="d" name="d" x={360} y={0} w={100} h={80}>\n' +
          '    <Rect id="child" name="child" x={0} y={0} w={20} h={20} />\n' +
          '  </Frame>\n' +
          '  <Frame id="e" name="e" x={480} y={0} w={100} h={80} />\n',
      ),
      authored: new Set(),
      parentId: request.parentId,
      afterId: request.afterId,
      beforeId: request.beforeId,
    });
    expect(verdict).toMatchObject({ kind: 'patch', addedIds: ['d', 'child', 'e'] });
    if (verdict.kind !== 'patch') return;
    expect(verdict.candidateDoc.nodes.has('e')).toBe(true);
    expect(verdict.candidateDoc.nodes.get('child')?.parentId).toBe('d');
  });

  it('gives copied source ids fresh identities when inserting new cards', () => {
    const request = insert();
    const verdict = validateCompletion({
      shape: 'insert',
      window: request.window,
      candidateText: composeInsertText(request, rect('c', 360) + rect('c', 480)),
      authored: new Set(),
      parentId: request.parentId,
      afterId: request.afterId,
      beforeId: request.beforeId,
    });
    expect(verdict.kind).toBe('patch');
    if (verdict.kind !== 'patch') return;
    expect(verdict.addedIds).toHaveLength(2);
    expect(new Set(verdict.addedIds).size).toBe(2);
    expect(verdict.addedIds).not.toContain('c');
    expect(verdict.candidateDoc.nodes.get('c')).toEqual(request.window.doc.nodes.get('c'));
  });

  it('does not reassign an existing suffix node when a generated card copies its id', () => {
    const request = buildInsertRequest(rowDocument(), {
      pageId: 'p1',
      focusIds: ['b'],
      maxChars: 100_000,
    })!;
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: composeInsertText(request, rect('c', 360)),
        authored: new Set(),
        parentId: request.parentId,
        afterId: request.afterId,
        beforeId: request.beforeId,
      }),
    ).toMatchObject({ kind: 'rejected' });
  });

  it('permits a small edge badge to overlap a card without treating it as a duplicate card', () => {
    const request = insert();
    const candidateText = composeInsertText(
      request,
      '    <Rect id="badge" name="badge" x={210} y={-10} w={20} h={20} />\n',
    );
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText,
        authored: new Set(),
        parentId: request.parentId,
        afterId: request.afterId,
        beforeId: request.beforeId,
      }),
    ).toMatchObject({ kind: 'patch', addedIds: ['badge'] });
  });

  it('abstains from a small unrelated object far from the selected row', () => {
    const request = insert();
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: composeInsertText(
          request,
          '    <Rect id="random" name="random" x={600} y={230} w={33} h={47} />\n',
        ),
        authored: new Set(),
        parentId: request.parentId,
        afterId: request.afterId,
        beforeId: request.beforeId,
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'out-of-window' });
  });

  it('rejects a completion that closes the parent early and continues at the page root', () => {
    const request = insert();
    const text = composeInsertText(
      request,
      '  </Frame>\n  <Rect id="d" name="d" x={0} y={400} w={10} h={10} />\n  <Frame id="f9" name="f9" x={0} y={0} w={1} h={1}>\n',
    );
    const verdict = validateCompletion({
      shape: 'insert',
      window: request.window,
      candidateText: text,
      authored: new Set(),
    });
    expect(verdict.kind).toBe('rejected');
    if (verdict.kind !== 'rejected') return;
    expect(['out-of-window', 'forbidden-op', 'unparseable']).toContain(
      verdict.reason,
    );
  });

  it('rejects nodes that escape the hole as out-of-window even when nothing collides', () => {
    const request = insert();
    const escaped =
      '  </Frame>\n  <Rect id="d" name="d" x={0} y={400} w={10} h={10} />\n  <Frame id="f9" name="f9" x={1000} y={1000} w={1} h={1}>\n';
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: composeInsertText(request, escaped),
        authored: new Set(),
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'out-of-window' });
    // The same nodes written INSIDE the hole are fine: the rule is about where the text went, not the nodes.
    const inside =
      '    <Rect id="d" name="d" x={0} y={400} w={10} h={10} />\n    <Frame id="f9" name="f9" x={1000} y={1000} w={1} h={1}>\n      <Rect id="g" name="g" x={0} y={0} w={1} h={1} />\n    </Frame>\n';
    const verdict = validateCompletion({
      shape: 'insert',
      window: request.window,
      candidateText: composeInsertText(request, inside),
      authored: new Set(),
    });
    expect(verdict).toMatchObject({
      kind: 'patch',
      addedIds: ['d', 'f9', 'g'],
    });
    // Filling the hole AND escaping it spreads the adds over two sibling lists.
    const split =
      rect('d', 360) +
      '  </Frame>\n  <Rect id="e" name="e" x={600} y={400} w={10} h={10} />\n  <Frame id="f9" name="f9" x={1000} y={1000} w={1} h={1}>\n';
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: composeInsertText(request, split),
        authored: new Set(),
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'out-of-window' });
  });

  it('with the request anchor, rejects an early close even when the text reads as an insertion one level up', () => {
    // `f1` is the LAST child of `o`, so closing `f1` and continuing is byte-identical to inserting at the end of `o`.
    let doc: CrystalDocument = {
      ...emptyDocument(),
      pages: [{ id: 'p1', name: 'Home' }],
    };
    doc = withNode(
      doc,
      node('o', 'frame', null, { x: 0, y: 0, w: 1000, h: 1000 }),
    );
    doc = withNode(
      doc,
      node('f1', 'frame', 'o', { x: 0, y: 0, w: 400, h: 100 }),
    );
    doc = withNode(doc, node('a', 'rect', 'f1', { x: 0, y: 0, w: 100, h: 80 }));
    doc = withNode(
      doc,
      node('b', 'rect', 'f1', { x: 120, y: 0, w: 100, h: 80 }),
    );
    const request = buildInsertRequest(doc, {
      pageId: 'p1',
      focusIds: ['b'],
      maxChars: 100_000,
    })!;
    expect(request.parentId).toBe('f1');
    const text = composeInsertText(
      request,
      '    </Frame>\n    <Rect id="d" name="d" x={500} y={500} w={10} h={10} />\n    <Frame id="f9" name="f9" x={700} y={700} w={1} h={1}>\n',
    );
    // Without the anchor the text alone reads as an insertion at the end of `o`.
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: text,
        authored: new Set(),
      }).kind,
    ).toBe('patch');
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: text,
        authored: new Set(),
        parentId: request.parentId,
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'out-of-window' });
    // The anchor does not get in the way of a completion that stays in the hole, nor of nested adds.
    const inside =
      '      <Frame id="g" name="g" x={240} y={0} w={100} h={80}>\n        <Rect id="h" name="h" x={0} y={0} w={10} h={10} />\n      </Frame>\n';
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: composeInsertText(request, inside),
        authored: new Set(),
        parentId: request.parentId,
      }),
    ).toMatchObject({ kind: 'patch', addedIds: ['g', 'h'] });
  });

  it('rejects an invalid value on a window node as invalid-attrs instead of silently unsetting it', () => {
    const request = insert();
    const text = composeInsertText(request, rect('d', 360)).replace(
      '<Rect id="a" name="a" x={0} y={0} w={100} h={80} radius={8}',
      '<Rect id="a" name="a" x={0} y={0} w={100} h={80} radius={-5}',
    );
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: text,
        authored: new Set(),
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'invalid-attrs' });
  });

  it('allows a set on a window node under insert, and rejects a removal as forbidden-op', () => {
    const request = insert();
    const moved = composeInsertText(request, '').replace(
      '<Rect id="a" name="a" x={0}',
      '<Rect id="a" name="a" x={7}',
    );
    const verdict = validateCompletion({
      shape: 'insert',
      window: request.window,
      candidateText: moved,
      authored: new Set(),
    });
    // `a` is in the window, so a set on it is allowed under insert; this proves the positive case first
    expect(verdict.kind).toBe('patch');
    const removed = composeInsertText(request, '').replace(
      / *<Rect id="c"[^\n]*\n/,
      '',
    );
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: removed,
        authored: new Set(),
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'forbidden-op' });
  });

  it('rejects an overlapping sibling as a collision, but not inside an auto-layout parent', () => {
    const request = insert();
    const overlapping = composeInsertText(request, rect('d', 250));
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: overlapping,
        authored: new Set(),
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'collision' });
    const layoutText = composeInsertText(request, rect('d', 250)).replace(
      'w={400} h={100}',
      'w={400} h={100} layout="row"',
    );
    const layoutWindow = {
      ...request.window,
      doc: { ...request.window.doc, nodes: new Map(request.window.doc.nodes) },
    };
    layoutWindow.doc.nodes.set('f1', {
      ...request.window.doc.nodes.get('f1')!,
      attrs: { ...request.window.doc.nodes.get('f1')!.attrs, layout: 'row' },
    });
    expect(
      validateCompletion({
        shape: 'insert',
        window: layoutWindow,
        candidateText: layoutText,
        authored: new Set(),
      }).kind,
    ).toBe('patch');
  });

  it('allows a long valid continuation and rejects a slice under a frame', () => {
    const request = insert();
    const many = Array.from({ length: 65 }, (_, i) =>
      rect(`n${i}`, 360 + i * 120),
    ).join('');
    const continuation = validateCompletion({
      shape: 'insert',
      window: request.window,
      candidateText: composeInsertText(request, many),
      authored: new Set(),
    });
    expect(continuation.kind).toBe('patch');
    if (continuation.kind === 'patch')
      expect(continuation.addedIds).toHaveLength(65);
    const slice = composeInsertText(
      request,
      '    <Slice id="s" name="s" x={360} y={0} w={10} h={10} />\n',
    );
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: slice,
        authored: new Set(),
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'cannot-accept-child' });
  });

  it('rejects an instance of the set it would be placed in, directly or nested under a new frame', () => {
    let doc: CrystalDocument = {
      ...emptyDocument(),
      pages: [{ id: 'p1', name: 'Home' }],
    };
    doc = withNode(
      doc,
      node(
        'S',
        'frame',
        null,
        { x: 0, y: 0, w: 400, h: 200 },
        { axes: [], defaultVariant: 'v1' },
      ),
    );
    doc = withNode(
      doc,
      node(
        'v1',
        'frame',
        'S',
        { x: 20, y: 20, w: 360, h: 100 },
        { variant: {} },
      ),
    );
    doc = withNode(doc, node('a', 'rect', 'v1', { x: 0, y: 0, w: 100, h: 80 }));
    doc = withNode(
      doc,
      node('b', 'rect', 'v1', { x: 120, y: 0, w: 100, h: 80 }),
    );
    const request = buildInsertRequest(doc, {
      pageId: 'p1',
      focusIds: ['b'],
      maxChars: 100_000,
    })!;
    const direct =
      '        <Instance id="i" name="i" x={240} y={0} w={100} h={80} of="v1" ofSet="S" />\n';
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: composeInsertText(request, direct),
        authored: new Set(),
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'cannot-accept-child' });
    const nested =
      '        <Frame id="g" name="g" x={240} y={0} w={100} h={80}>\n          <Instance id="i" name="i" x={0} y={0} w={10} h={10} of="v1" ofSet="S" />\n        </Frame>\n';
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: composeInsertText(request, nested),
        authored: new Set(),
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'cannot-accept-child' });
  });

  it('rejects reuse of an instance whose component source does not exist', () => {
    const request = insert();
    const text = composeInsertText(
      request,
      '      <Instance id="new-instance" name="Card" x={360} y={0} w={100} h={80} of="missing-variant" ofSet="missing-set" />\n',
    );
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: text,
        authored: new Set(),
        parentId: request.parentId,
        afterId: request.afterId,
        beforeId: request.beforeId,
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'invalid-attrs' });
  });

  it('accepts a real component instance whose source is on another page of the same project', () => {
    let doc: CrystalDocument = {
      ...rowDocument(),
      pages: [...rowDocument().pages, { id: 'lib', name: 'Library' }],
    };
    doc = withNode(
      doc,
      node(
        'S',
        'frame',
        null,
        { x: 0, y: 0, w: 100, h: 80 },
        { axes: [], defaultVariant: 'V' },
        'lib',
      ),
    );
    doc = withNode(
      doc,
      node(
        'V',
        'frame',
        'S',
        { x: 0, y: 0, w: 100, h: 80 },
        { variant: {} },
        'lib',
      ),
    );
    const request = buildInsertRequest(doc, {
      pageId: 'p1',
      focusIds: ['c'],
      maxChars: 100_000,
    })!;
    const text = composeInsertText(
      request,
      '      <Instance id="new-instance" name="Card" x={360} y={0} w={100} h={80} of="V" ofSet="S" />\n',
    );
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: text,
        authored: new Set(),
        parentId: request.parentId,
        afterId: request.afterId,
        beforeId: request.beforeId,
      }),
    ).toMatchObject({ kind: 'patch', addedIds: ['new-instance'] });
  });

  it('rejects a slice nested under a new frame as cannot-accept-child', () => {
    const request = insert();
    const text = composeInsertText(
      request,
      '    <Frame id="g" name="g" x={360} y={0} w={30} h={30}>\n      <Slice id="s" name="s" x={0} y={0} w={10} h={10} />\n    </Frame>\n',
    );
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: text,
        authored: new Set(),
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'cannot-accept-child' });
  });

  it('reports garbage as unparseable', () => {
    const request = insert();
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: '<<<<',
        authored: new Set(),
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'unparseable' });
  });
});

describe('validateCompletion — edit', () => {
  const rewrite = (radius: number) => {
    const request = edit();
    return {
      request,
      text: composeEditText(
        request,
        request.region
          .replace(CURSOR_MARKER, '')
          .replaceAll('radius={8}', `radius={${radius}}`),
      ),
    };
  };

  it('accepts attribute changes on window nodes as set ops and lists them as changed', () => {
    const { request, text } = rewrite(12);
    const verdict = validateCompletion({
      shape: 'edit',
      window: request.window,
      candidateText: text,
      authored: new Set(),
    });
    expect(verdict.kind).toBe('patch');
    if (verdict.kind !== 'patch') return;
    expect(verdict.patch.every((op) => op.op === 'set')).toBe(true);
    expect([...verdict.changedIds].sort()).toEqual(['a', 'b', 'c']);
  });

  it('accepts a text continuation, but preserves text the user has authored', () => {
    const parsed = parse(
      '<Crystal version="1"><Page id="p1" name="Audit"><Frame id="frame" x={0} y={0} w={300} h={200}><Text id="label" x={0} y={0} w={100} h={30}>Krok 1</Text></Frame></Page></Crystal>',
      { mode: 'strict' },
    );
    if (!parsed.ok) throw new Error('Bad text fixture');
    const request = buildEditRequest(parsed.doc, {
      pageId: 'p1',
      focusIds: ['label'],
      editHistory: [],
      cursorAfterId: 'label',
      maxChars: 100_000,
    })!;
    const candidateText = composeEditText(
      request,
      request.region.replace(CURSOR_MARKER, '').replace('Krok 1', 'Krok 2'),
    );
    const input = {
      shape: 'edit' as const,
      window: request.window,
      candidateText,
    };
    expect(validateCompletion({ ...input, authored: new Set() })).toMatchObject(
      {
        kind: 'patch',
        patch: [expect.objectContaining({ op: 'text', id: 'label' })],
        changedIds: ['label'],
      },
    );
    expect(
      validateCompletion({ ...input, authored: new Set(['label:text']) }),
    ).toMatchObject({
      kind: 'rejected',
      reason: 'nothing-left',
    });
  });

  it('rejects an edit that moves a card onto another card', () => {
    const request = buildEditRequest(rowDocument(), {
      pageId: 'p1',
      focusIds: ['b'],
      editHistory: [],
      cursorAfterId: 'b',
      maxChars: 100_000,
    })!;
    const candidateText = composeEditText(
      request,
      request.region
        .replace(CURSOR_MARKER, '')
        .replace('id="b" name="b" x={120}', 'id="b" name="b" x={0}'),
    );
    expect(
      validateCompletion({
        shape: 'edit',
        window: request.window,
        candidateText,
        authored: new Set(),
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'collision' });
  });

  it.each([
    ['locked', { locked: true }],
    ['hidden', { visible: false }],
  ] as const)('does not edit a %s layer', (_label, appearance) => {
    const base = rowDocument();
    const middle = base.nodes.get('b')!;
    const doc = withNode(base, {
      ...middle,
      attrs: { ...middle.attrs, ...appearance },
    });
    const request = buildEditRequest(doc, {
      pageId: 'p1',
      focusIds: ['b'],
      editHistory: [],
      cursorAfterId: 'b',
      maxChars: 100_000,
    })!;
    const candidateText = composeEditText(
      request,
      request.region
        .replace(CURSOR_MARKER, '')
        .replaceAll('radius={8}', 'radius={12}'),
    );
    expect(
      validateCompletion({
        shape: 'edit',
        window: request.window,
        candidateText,
        authored: new Set(['a:radius', 'c:radius']),
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'forbidden-op' });
  });

  it('cuts authored attributes silently and reports nothing-left when nothing remains', () => {
    const { request, text } = rewrite(12);
    const partial = validateCompletion({
      shape: 'edit',
      window: request.window,
      candidateText: text,
      authored: new Set(['a:radius']),
    });
    expect(partial.kind).toBe('patch');
    if (partial.kind === 'patch')
      expect([...partial.changedIds].sort()).toEqual(['b', 'c']);
    const none = validateCompletion({
      shape: 'edit',
      window: request.window,
      candidateText: text,
      authored: new Set(['a:radius', 'b:radius', 'c:radius']),
    });
    expect(none).toMatchObject({ kind: 'rejected', reason: 'nothing-left' });
  });

  it('previews only what survives the authored cut: the candidate document drops the cut value', () => {
    const request = edit();
    const region = request.region
      .replace(CURSOR_MARKER, '')
      .replace(
        '<Rect id="a" name="a" x={0} y={0} w={100} h={80} radius={8}',
        '<Rect id="a" name="a" x={5} y={7} w={100} h={80} radius={8}',
      );
    // `y` is the user's; `x` shares its engine component (transform), so the override carries both.
    const verdict = validateCompletion({
      shape: 'edit',
      window: request.window,
      candidateText: composeEditText(request, region),
      authored: new Set(['a:y']),
    });
    expect(verdict.kind).toBe('patch');
    if (verdict.kind !== 'patch') return;
    expect(verdict.patch).toEqual([
      expect.objectContaining({
        op: 'set',
        id: 'a',
        attrs: { x: 5 },
        unset: [],
      }),
    ]);
    // The ghost renders from `candidateDoc`: it must show the kept move and the user's own `y`.
    expect(verdict.candidateDoc.nodes.get('a')?.attrs).toMatchObject({
      x: 5,
      y: 0,
    });
    const override = componentPatchFor(verdict.candidateDoc.nodes.get('a')!, [
      'x',
    ]);
    expect(override.transform).toMatchObject({ x: 5, y: 0 });
  });

  it('keeps all valid set operations while cutting the attrs the user authored', () => {
    let doc: CrystalDocument = {
      ...emptyDocument(),
      pages: [{ id: 'p1', name: 'Home' }],
    };
    doc = withNode(
      doc,
      node('f1', 'frame', null, { x: 0, y: 0, w: 2000, h: 100 }),
    );
    const ids = Array.from({ length: 9 }, (_, i) => `r${i}`);
    ids.forEach(
      (id, i) =>
        (doc = withNode(
          doc,
          node(
            id,
            'rect',
            'f1',
            { x: i * 120, y: 0, w: 100, h: 80 },
            { radius: 8 },
          ),
        )),
    );
    const request = buildEditRequest(doc, {
      pageId: 'p1',
      focusIds: ['r0'],
      editHistory: [],
      cursorAfterId: 'r0',
      maxChars: 100_000,
    })!;
    const text = composeEditText(
      request,
      request.region
        .replace(CURSOR_MARKER, '')
        .replaceAll('radius={8}', 'radius={12}'),
    );
    const all = validateCompletion({
      shape: 'edit',
      window: request.window,
      candidateText: text,
      authored: new Set(),
    });
    expect(all.kind).toBe('patch');
    if (all.kind === 'patch') expect(all.changedIds).toHaveLength(9);
    const protectedEdit = validateCompletion({
      shape: 'edit',
      window: request.window,
      candidateText: text,
      authored: new Set(['r0:radius']),
    });
    expect(protectedEdit.kind).toBe('patch');
    if (protectedEdit.kind === 'patch') {
      expect(protectedEdit.changedIds).toHaveLength(8);
      expect(protectedEdit.changedIds).not.toContain('r0');
    }
  });

  it('rejects an add under edit as forbidden-op', () => {
    const request = edit();
    const text = composeEditText(
      request,
      request.region
        .replace(CURSOR_MARKER, '')
        .replace('</Frame>', rect('d', 360) + '  </Frame>'),
    );
    expect(
      validateCompletion({
        shape: 'edit',
        window: request.window,
        candidateText: text,
        authored: new Set(),
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'forbidden-op' });
  });

  it('does not detach an existing token binding while propagating a style edit', () => {
    const binding = { 'cornerRadius:all': { source: '{radii.card}' } };
    let doc = rowDocument();
    doc = withNode(
      doc,
      node(
        'b',
        'rect',
        'f1',
        { x: 120, y: 0, w: 100, h: 80 },
        { radius: 8, bind: binding },
      ),
      1,
    );
    const request = buildEditRequest(doc, {
      pageId: 'p1',
      focusIds: ['b'],
      editHistory: [],
      cursorAfterId: 'b',
      maxChars: 100_000,
    })!;
    const rewritten = request.region
      .replace(CURSOR_MARKER, '')
      .replace(` bind={${JSON.stringify(binding)}}`, '');
    expect(
      validateCompletion({
        shape: 'edit',
        window: request.window,
        candidateText: composeEditText(request, rewritten),
        authored: new Set(),
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'forbidden-op' });
  });
});
