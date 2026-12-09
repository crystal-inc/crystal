import { describe, expect, it } from 'vitest';
import { CompactTextBodies } from '../../src/compact/CompactTextBodies';
import { initialTextBodyUpdate } from '../../src/scene/textBodyStore';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function bodies() {
  const updates = new Map<string, Uint8Array[]>();
  const store = new CompactTextBodies({
    clientID: 7,
    bodyUpdates: (id) => updates.get(id) ?? [],
    recordBodyUpdate: () => {},
  });
  return { store, updates };
}

describe('CompactTextBodies — building a body', () => {
  // Opening a file builds every text body (the font scan reads them all). A
  // Y.Doc without a guid mints a uuidv4 — ~30 crypto.getRandomValues calls —
  // which cost 1.2 s of a 100k-node file's open; a body names its own.
  it('names each body document instead of minting a random guid', () => {
    const { store, updates } = bodies();
    updates.set('t1', [
      initialTextBodyUpdate(
        {
          type: 'doc',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Hi' }] },
          ],
        },
        3,
      ),
    ]);
    const doc = store.bodyDoc('t1');
    expect(doc.guid).not.toMatch(UUID);
    expect(doc.guid).toContain('t1');
    expect(doc.clientID).toBe(7);
    expect(store.fragment('t1').toString()).toContain('Hi');
    expect(store.bodyDoc('t2').guid).not.toBe(doc.guid);
  });
});
