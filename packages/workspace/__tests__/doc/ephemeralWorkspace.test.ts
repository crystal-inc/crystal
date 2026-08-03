import { describe, expect, it } from 'vitest';
import { WorkspaceDoc } from '../../src';

describe('ephemeral workspace documents', () => {
  it('creates an unpooled document that bootstraps exactly once', async () => {
    const doc = await WorkspaceDoc.createEphemeral({ workspaceId: 'eph-1' });
    expect(doc.getPages()).toHaveLength(1);
    await doc.destroy();
  });

  it('does not share an instance with a pooled open of the same id', async () => {
    const a = await WorkspaceDoc.createEphemeral({ workspaceId: 'eph-2' });
    const b = await WorkspaceDoc.createEphemeral({ workspaceId: 'eph-2' });
    expect(a).not.toBe(b);
    await a.destroy();
    await b.destroy();
  });

  it('tears down immediately on destroy rather than deferring to the pool', async () => {
    const doc = await WorkspaceDoc.createEphemeral({ workspaceId: 'eph-3' });
    await doc.destroy();
    const again = await WorkspaceDoc.createEphemeral({ workspaceId: 'eph-3' });
    expect(again).not.toBe(doc);
    await again.destroy();
  });

  it('stores exact font tuples and returns defensive copies', async () => {
    const doc = await WorkspaceDoc.createEphemeral({ workspaceId: 'eph-4' });
    const bytes = new Uint8Array([1, 2, 3, 4]);
    doc.addFont({ id: 'font-1', family: 'Inter', weight: 400, italic: false, bytes });

    const read = doc.getFont('font-1');
    expect(read).toEqual({
      id: 'font-1', family: 'Inter', weight: 400, italic: false, bytes: new Uint8Array([1, 2, 3, 4]),
    });

    // Mutating either side must not affect the stored bytes.
    bytes[0] = 99;
    read!.bytes[1] = 99;
    expect(doc.getFont('font-1')?.bytes).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(doc.getFonts()).toEqual([expect.objectContaining({ id: 'font-1', family: 'Inter' })]);

    await doc.destroy();
  });

  it('returns null for an unknown font id', async () => {
    const doc = await WorkspaceDoc.createEphemeral({ workspaceId: 'eph-5' });
    expect(doc.getFont('missing')).toBeNull();
    await doc.destroy();
  });

  it('keeps registered fonts outside the undo scope, like images', async () => {
    const doc = await WorkspaceDoc.createEphemeral({ workspaceId: 'eph-7' });
    await doc.atomic('Register font', () => {
      doc.addFont({ id: 'font-1', family: 'Inter', weight: 400, italic: false, bytes: new Uint8Array([1, 2, 3]) });
      doc.addImage('img-1', new Uint8Array([4, 5, 6]));
    });

    doc.undo.undo();

    // A resource registry is a keyed byte cache, not user-undoable state: the
    // bytes survive as a dedup-forever orphan rather than disappearing under a
    // node that may still reference them.
    expect(doc.getFont('font-1')?.bytes).toEqual(new Uint8Array([1, 2, 3]));
    expect(doc.getImage('img-1')).toEqual(new Uint8Array([4, 5, 6]));

    await doc.destroy();
  });

  it('returns defensive copies of image bytes too', async () => {
    const doc = await WorkspaceDoc.createEphemeral({ workspaceId: 'eph-6' });
    const bytes = new Uint8Array([9, 8, 7]);
    doc.addImage('img-1', bytes);
    bytes[0] = 0;
    expect(doc.getImage('img-1')).toEqual(new Uint8Array([9, 8, 7]));

    const read = doc.getImage('img-1');
    read![2] = 0;
    expect(doc.getImage('img-1')).toEqual(new Uint8Array([9, 8, 7]));

    await doc.destroy();
  });
});
