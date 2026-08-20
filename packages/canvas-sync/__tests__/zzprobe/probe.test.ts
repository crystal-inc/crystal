/**
 * THROWAWAY review probes. Delete after the review.
 */
import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '@glaze/universal-plugin';
import { clientMessage, encodeFrame, type HostMessage, type ObservedNode, type ObservedPage, type PageAdoption } from '../../src/protocol';
import { createMemorySyncRecordStore } from '../../src/record';
import { createCanvasSyncSession } from '../../src/session/canvasSyncSession';
import { documentNode, fakeDocument, type FakeDocument } from '../session/_fakeDocument';

const HOST = { name: 'Crystal', version: '0.0.0' } as const;

function session(document: FakeDocument, records = createMemorySyncRecordStore(), now: () => number = () => 100) {
  const pushed: HostMessage[] = [];
  const sync = createCanvasSyncSession({
    document: document.port,
    host: HOST,
    registry: CAPABILITIES,
    capabilityHost: 'glaze',
    records,
    now,
    send: (_c, message) => pushed.push(message),
  });
  sync.open('c1', 'token-1');
  const settle = async () => {
    for (let i = 0; i < 40; i += 1) await Promise.resolve();
  };
  return { sync, document, records, pushed, settle };
}

const hello = (sync: ReturnType<typeof session>['sync']) =>
  sync.receive('c1', encodeFrame(clientMessage('session.hello', 'h', { client: { name: 'probe', version: '1', capabilityHost: 'figma' } })));

const pair = async (
  sync: ReturnType<typeof session>['sync'],
  pages: readonly ObservedPage[],
  nodes: readonly ObservedNode[],
  adopt: PageAdoption = 'client',
  fileKey = 'client-file',
) => {
  await hello(sync);
  return sync.receive(
    'c1',
    encodeFrame(clientMessage('file.pair', 'p', { fileKey, fileName: 'Client file', adopt, pages, nodes, dropped: [], unreadable: [] })),
  );
};

const cnode = (nodeKey: string, pageKey: string, name = nodeKey): ObservedNode => ({
  nodeKey,
  pageKey,
  kind: 'rect',
  parentKey: null,
  index: 0,
  properties: { name, x: 0, y: 0 },
});

// ---------------------------------------------------------------------------
// CRITERION 4 — two files, both `Page 1` and `Page 2`, different work.
// ---------------------------------------------------------------------------

describe('probe: criterion 4 at the SESSION level', () => {
  const clientPages: ObservedPage[] = [
    { pageKey: 'fig-A', name: 'Page 1', index: 0 },
    { pageKey: 'fig-B', name: 'Page 2', index: 1 },
  ];
  const docPages = [
    { id: 'doc-A', name: 'Page 1', index: 0 },
    { id: 'doc-B', name: 'Page 2', index: 1 },
  ];

  it('adopting the client rebuilds the document, and never lays Page 1 over Page 1', async () => {
    const document = fakeDocument(
      [
        documentNode('doc-token', { pageId: 'doc-A', properties: { name: 'Token' } }),
        documentNode('doc-icon', { pageId: 'doc-B', properties: { name: 'Icon' } }),
      ],
      { id: 'doc-file', name: 'Crystal' },
      docPages,
    );
    const { sync, settle } = session(document);
    await pair(sync, clientPages, [cnode('fig-hero', 'fig-A', 'Hero'), cnode('fig-cta', 'fig-B', 'Cta')]);
    await settle();

    // The document should now hold the CLIENT's work, on pages the pairing built.
    const names = document.nodes().map((n) => n.properties.name).sort();
    expect(names).toEqual(['Cta', 'Hero']);
    // The document's original pages must be gone (they were adopted away).
    expect(document.pages().map((p) => p.id)).not.toContain('doc-A');
    expect(document.pages().map((p) => p.id)).not.toContain('doc-B');
    expect(document.pages().map((p) => p.name)).toEqual(['Page 1', 'Page 2']);
    // And each node landed on the page that corresponds to ITS client page.
    const byPage = new Map(document.pages().map((p) => [p.id, p.name]));
    const placed = document.nodes().map((n) => [byPage.get(n.pageId), n.properties.name]);
    expect(placed).toEqual([['Page 1', 'Hero'], ['Page 2', 'Cta']]);
  });

  it('a SECOND pairing pass keeps the built correspondence — no re-adoption, no duplication', async () => {
    const document = fakeDocument([], { id: 'doc-file', name: 'Crystal' }, docPages);
    const { sync, settle } = session(document);
    await pair(sync, clientPages, [cnode('fig-hero', 'fig-A', 'Hero')]);
    await settle();
    const afterFirst = document.pages().length;

    // Same client, pairs again (a reconnect).
    await pair(sync, clientPages, [cnode('fig-hero', 'fig-A', 'Hero')]);
    await settle();
    expect(document.pages()).toHaveLength(afterFirst);
    expect(document.nodes()).toHaveLength(1);
  });

  it('a page RENAMED on both sides to the same name is still two distinct pages', async () => {
    // Adopt the document: the client is rebuilt. Then rename so names collide.
    const document = fakeDocument([], { id: 'doc-file', name: 'Crystal' }, docPages);
    const { sync, settle, pushed } = session(document);
    await pair(sync, clientPages, [], 'document');
    await settle();
    const writes = pushed.flatMap((m) => (m.kind === 'file.write' ? [m.body] : []));
    // The client is asked to make two pages and delete its own two.
    const kinds = writes.flatMap((w) => w.pages.map((p) => p.kind));
    expect(kinds.filter((k) => k === 'create-page')).toHaveLength(2);
    expect(kinds.filter((k) => k === 'delete-page')).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// CRITERION 4 — attack: can a page correspondence be forged by the CLIENT?
// ---------------------------------------------------------------------------

describe('probe: can the client forge a page correspondence', () => {
  it('a client that reports createdPages with a ref it was never given binds anyway', async () => {
    const document = fakeDocument([], { id: 'doc-file', name: 'Crystal' }, [
      { id: 'doc-A', name: 'Home', index: 0 },
    ]);
    const { sync, settle } = session(document);
    await pair(sync, [{ pageKey: 'fig-A', name: 'Home', index: 0 }], []);
    await settle();

    // Crystal makes a page; the client is asked to create it under some ref.
    document.addPage('doc-B', 'Explorations');
    await settle();

    // Now the client lies: it reports a createdPages entry for a ref that is not
    // the one asked for, pointing at its OWN existing page.
    await sync.receive(
      'c1',
      encodeFrame(clientMessage('file.written', 'w', {
        fileKey: 'client-file',
        observedAt: 500,
        applied: 1,
        created: [],
        createdPages: [{ ref: 'sk-999', pageKey: 'fig-A' }],
        rejected: [],
        rejectedPages: [],
        pages: [{ pageKey: 'fig-A', name: 'Home', index: 0 }],
        nodes: [],
        dropped: [],
      })),
    );
    await settle();
    // What happened to fig-A's correspondence?
    const pairing = sync.pairings()[0]!;
    // eslint-disable-next-line no-console
    console.log('mappedPages after forged createdPages:', pairing.mappedPages, 'pages:', document.pages());
  });
});

// ---------------------------------------------------------------------------
// CRITERION 7 — restart at the file shape.
// ---------------------------------------------------------------------------

describe('probe: criterion 7 restart', () => {
  it('survives a restart with the page mapping, and does not re-adopt', async () => {
    const records = createMemorySyncRecordStore();
    const document = fakeDocument([], { id: 'doc-file', name: 'Crystal' }, [
      { id: 'doc-A', name: 'Page 1', index: 0 },
    ]);
    const first = session(document, records);
    await pair(first.sync, [
      { pageKey: 'fig-A', name: 'Page 1', index: 0 },
      { pageKey: 'fig-B', name: 'Page 2', index: 1 },
    ], [cnode('fig-hero', 'fig-A', 'Hero'), cnode('fig-cta', 'fig-B', 'Cta')]);
    await first.settle();
    expect(document.pages()).toHaveLength(2);
    const pagesBefore = document.pages().map((p) => p.id);
    first.sync.dispose();

    // Restart: a fresh session over the same document and the same records.
    const second = session(document, records);
    expect(second.sync.pairings()).toHaveLength(1);
    expect(second.sync.pairings()[0]!.mappedPages).toBe(2);
    await pair(second.sync, [
      { pageKey: 'fig-A', name: 'Page 1', index: 0 },
      { pageKey: 'fig-B', name: 'Page 2', index: 1 },
    ], [cnode('fig-hero', 'fig-A', 'Hero'), cnode('fig-cta', 'fig-B', 'Cta')]);
    await second.settle();
    expect(document.pages().map((p) => p.id)).toEqual(pagesBefore);
    expect(document.nodes()).toHaveLength(2);
  });
});
