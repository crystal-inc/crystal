import { expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  hydrateTextFragment,
  setPlainTextOnYFragment,
  textBodyRevision,
} from '../../../src/nodes';

const body = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

it.skipIf(!global.gc)(
  'releases completed edits while measured text layers stay open',
  async () => {
    const doc = new Y.Doc();
    const edits: WeakRef<Y.Transaction>[] = [];
    try {
      for (let i = 0; i < 32; i++) {
        const fragment = doc.getXmlFragment(String(i));
        textBodyRevision(fragment);
        doc.transact((tx) => {
          edits.push(new WeakRef(tx));
          setPlainTextOnYFragment(fragment, 'edited');
        });
      }
      for (let attempt = 0; attempt < 12; attempt++) {
        await new Promise<void>((resolve) => setImmediate(resolve));
        global.gc!();
        if (edits.every((edit) => !edit.deref())) break;
      }
      expect(edits.filter((edit) => edit.deref())).toHaveLength(0);
      expect(doc.share.size).toBe(32);
    } finally {
      doc.destroy();
    }
  },
);

it('keeps a body revision stable inside a transaction until that body changes', () => {
  const doc = new Y.Doc();
  const edited = doc.getXmlFragment('edited');
  const untouched = doc.getXmlFragment('untouched');
  hydrateTextFragment(edited, body('a'));
  hydrateTextFragment(untouched, body('b'));
  const before = textBodyRevision(edited);
  const other = textBodyRevision(untouched);
  doc.transact(() => {
    expect(textBodyRevision(edited)).toBe(before);
    setPlainTextOnYFragment(edited, 'c');
    const during = textBodyRevision(edited);
    expect(during).not.toBe(before);
    expect(textBodyRevision(edited)).toBe(during);
    // Another body in the same open transaction keeps its cache key.
    expect(textBodyRevision(untouched)).toBe(other);
    setPlainTextOnYFragment(edited, 'd');
    expect(textBodyRevision(edited)).not.toBe(during);
  });
  const after = textBodyRevision(edited);
  expect(after).not.toBe(before);
  expect(textBodyRevision(edited)).toBe(after);
  expect(textBodyRevision(untouched)).toBe(other);
  doc.destroy();
});

it('sees an edit inside a nested element of a body', () => {
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment('body');
  hydrateTextFragment(fragment, body('a'));
  const before = textBodyRevision(fragment);
  doc.transact(() => {
    const text = (fragment.get(0) as Y.XmlElement).get(0) as Y.XmlText;
    text.insert(0, 'z');
    expect(textBodyRevision(fragment)).not.toBe(before);
  });
  doc.destroy();
});
