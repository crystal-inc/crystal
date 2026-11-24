import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '../../src/testing';
import { OutboundHold } from '../../src/atomic/OutboundHold';

describe('Yjs outbound hold of an atomic action', () => {
  it('is held for the whole action and released once on commit', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'outbound-hold-commit',
    });
    const seen: boolean[] = [];
    let releases = 0;
    doc.onOutboundRelease(() => {
      releases += 1;
      seen.push(doc.outboundHeld);
    });
    expect(doc.outboundHeld).toBe(false);
    await doc.atomic('Action', async () => {
      expect(doc.outboundHeld).toBe(true);
      await doc.atomic('Nested', () => expect(doc.outboundHeld).toBe(true));
      await Promise.resolve();
      expect(doc.outboundHeld).toBe(true);
    });
    expect(doc.outboundHeld).toBe(false);
    expect(releases).toBe(1);
    expect(seen).toEqual([false]);
    await doc.destroy();
  });

  it('is released after the rollback compensation has been written', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'outbound-hold-rollback',
    });
    let heldDuringCompensation = false;
    doc.ydoc.on('update', () => {
      heldDuringCompensation = doc.outboundHeld;
    });
    let releases = 0;
    doc.onOutboundRelease(() => (releases += 1));
    await expect(
      doc.atomic('Action', () => {
        doc.renamePage(doc.getPages()[0]!.id, 'Renamed');
        throw new Error('fail');
      }),
    ).rejects.toThrow();
    expect(heldDuringCompensation).toBe(true);
    expect(doc.outboundHeld).toBe(false);
    expect(releases).toBe(1);
    await doc.destroy();
  });

  it('nests, releases idempotently and runs every listener despite a throw', () => {
    const hold = new OutboundHold();
    const calls: string[] = [];
    hold.onRelease(() => {
      calls.push('a');
      throw new Error('a failed');
    });
    hold.onRelease(() => calls.push('b'));
    const outer = hold.hold();
    const inner = hold.hold();
    inner();
    inner();
    expect(hold.held).toBe(true);
    expect(calls).toEqual([]);
    expect(() => outer()).toThrow('a failed');
    expect(calls).toEqual(['a', 'b']);
    expect(hold.held).toBe(false);
    outer();
    expect(calls).toEqual(['a', 'b']);
  });
});
