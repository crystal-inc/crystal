import { describe, it, expect } from 'vitest';
import { createUniversal } from '../src/frontends/universal/universal';
import { solid } from '../src/paint';
import { stroke } from '../src/stroke';
import { fakeBackend } from './_fakeBackend';

describe('universal top-level one-shot creators', () => {
  it('createRectangle(cfg) returns a NodeId and commits ONE edit labeled "Create rectangle" (create + set-fills)', async () => {
    const { backend, committed, nodes } = fakeBackend();
    const u = createUniversal(backend);

    const ref = await u.createRectangle({ x: 10, fills: [solid('#f00')] });

    // returns the created node's id, which the fake host materialized
    expect(typeof ref).toBe('string');
    expect(nodes.has(ref)).toBe(true);

    // exactly one commit, labeled 'Create rectangle'
    expect(committed).toHaveLength(1);
    expect(committed[0]!.label).toBe('Create rectangle');

    // its ops include a create + a set-fills
    const kinds = committed[0]!.ops.map((o) => o.kind);
    expect(kinds).toContain('create');
    expect(kinds).toContain('set-fills');

    // the fake host node carries x + fills from the config
    const node = nodes.get(ref)!;
    expect(node.kind).toBe('rect');
    expect(node.x).toBe(10);
    expect(node.fills).toEqual([solid('#f00')]);
  });

  it('createEllipse(cfg) commits one edit labeled "Create ellipse" (create + set-strokes)', async () => {
    const { backend, committed, nodes } = fakeBackend();
    const u = createUniversal(backend);

    const ref = await u.createEllipse({ strokes: [stroke({ color: '#00f', width: 2 })] });

    expect(nodes.get(ref)!.kind).toBe('ellipse');
    expect(committed).toHaveLength(1);
    expect(committed[0]!.label).toBe('Create ellipse');
    const kinds = committed[0]!.ops.map((o) => o.kind);
    expect(kinds).toContain('create');
    expect(kinds).toContain('set-strokes');
  });

  it('createFrame() with no config still commits one create-only edit labeled "Create frame"', async () => {
    const { backend, committed, nodes } = fakeBackend();
    const u = createUniversal(backend);

    const ref = await u.createFrame();

    expect(nodes.get(ref)!.kind).toBe('frame');
    expect(committed).toHaveLength(1);
    expect(committed[0]!.label).toBe('Create frame');
    expect(committed[0]!.ops.map((o) => o.kind)).toEqual(['create']);
  });

  it('createText / createLine carry their own labels', async () => {
    const { backend, committed, nodes } = fakeBackend();
    const u = createUniversal(backend);

    const textRef = await u.createText({ characters: 'hi' });
    const lineRef = await u.createLine();

    expect(nodes.get(textRef)!.kind).toBe('text');
    expect(nodes.get(lineRef)!.kind).toBe('line');
    expect(committed.map((c) => c.label)).toEqual(['Create text', 'Create line']);
  });

  it('each shortcut is a distinct single-op-group commit (undo grouping preserved)', async () => {
    const { backend, committed } = fakeBackend();
    const u = createUniversal(backend);

    await u.createRectangle();
    await u.createEllipse();

    expect(committed).toHaveLength(2);
    expect(committed[0]!.label).toBe('Create rectangle');
    expect(committed[1]!.label).toBe('Create ellipse');
  });
});
