/// <reference types="@figma/plugin-typings" />
/** THROWAWAY review probes against the real figma client. Delete after review. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pairFigma, type PairedFigma } from '../figma-client/_pairedFigma';
import { documentNode } from '../session/_fakeDocument';

let paired: PairedFigma | undefined;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  paired?.dispose();
  paired = undefined;
  vi.useRealTimers();
});

const change = (kind: string, id: string, node: unknown, properties: readonly string[] = []): DocumentChange =>
  ({ type: kind, id, node, properties, origin: 'LOCAL' }) as unknown as DocumentChange;

describe('probe: criterion 4 end to end — two files, both Page 1 and Page 2', () => {
  it('adopting figma rebuilds Crystal; nothing is laid over anything', async () => {
    paired = await pairFigma({
      adopt: 'client',
      figmaSeed: (fake) => {
        const hero = fake.makeNode('RECTANGLE');
        hero.name = 'Marketing Hero';
        fake.page.appendChild(hero);
        const second = fake.makePage('fig-2', 'Page 2');
        const cta = fake.makeNode('RECTANGLE');
        cta.name = 'Marketing CTA';
        second.appendChild(cta);
      },
      documentSeed: [documentNode('doc-token', { properties: { name: 'DS Token' } })],
    });

    const byPage = new Map(paired.document.pages().map((p) => [p.id, p.name]));
    // eslint-disable-next-line no-console
    console.log('PAGES', paired.document.pages(), 'NODES', paired.document.nodes().map((n) => [byPage.get(n.pageId), n.properties.name]));
    expect(paired.document.nodes().map((n) => n.properties.name).sort()).toEqual(['Marketing CTA', 'Marketing Hero']);
    expect(paired.pairing()?.mappedPages).toBe(2);
  });

  it('adopting Crystal rebuilds figma, both pages', async () => {
    paired = await pairFigma({
      adopt: 'document',
      figmaSeed: (fake) => {
        const hero = fake.makeNode('RECTANGLE');
        hero.name = 'Marketing Hero';
        fake.page.appendChild(hero);
        fake.makePage('fig-2', 'Page 2');
      },
      documentSeed: [
        documentNode('doc-token', { properties: { name: 'DS Token' } }),
      ],
    });
    // eslint-disable-next-line no-console
    console.log('FIGMA PAGES', paired.pages().map((p) => [p.id, p.name, p.children.map((c) => c.name)]));
    expect(paired.named('Marketing Hero')).toBeUndefined();
    expect(paired.named('DS Token')).toBeDefined();
  });
});

describe('probe: criterion 8 — echo suppression for a PAGE change', () => {
  it('a rename made in Crystal does not bounce back from figma', async () => {
    paired = await pairFigma();
    const pageId = paired.document.pages()[0]!.id;
    paired.document.renamePage(pageId, 'Landing');
    await paired.settle();
    expect(paired.pages().map((p) => p.name)).toEqual(['Landing']);

    // figma announces our own page write, exactly as it would.
    const before = paired.sent.length;
    const page = paired.pages()[0]!;
    paired.announce([change('PROPERTY_CHANGE', page.id, page, ['name'])]);
    await paired.settle();
    expect(paired.sent.length, 'a page rename echo must not travel').toBe(before);
    expect(paired.document.pages()[0]!.name).toBe('Landing');
  });

  it('a reorder made in Crystal does not bounce back from figma', async () => {
    paired = await pairFigma({
      figmaSeed: (fake) => {
        fake.makePage('fig-2', 'Second');
      },
    });
    expect(paired.pages().map((p) => p.name)).toEqual(['Page 1', 'Second']);

    const docPages = paired.document.pages();
    // Move the second page to the front in Crystal.
    const second = docPages[1]!;
    paired.document.removePage(second.id);
    await paired.settle();
    // eslint-disable-next-line no-console
    console.log('after removing second:', paired.pages().map((p) => p.name));
  });

  it('a rename made in figma reaches Crystal', async () => {
    paired = await pairFigma();
    const page = paired.pages()[0]!;
    page.name = 'Renamed In Figma';
    paired.announce([change('PROPERTY_CHANGE', page.id, page, ['name'])]);
    await paired.settle();
    expect(paired.document.pages()[0]!.name).toBe('Renamed In Figma');
  });

  it('a page created in figma reaches Crystal, with the content on it', async () => {
    paired = await pairFigma();
    const made = paired.figma.makePage('fig-new', 'Made In Figma');
    const box = paired.figma.makeNode('RECTANGLE');
    box.name = 'Box';
    made.appendChild(box);
    paired.announce([change('CREATE', made.id, made), change('CREATE', box.id, box)]);
    await paired.settle();
    // eslint-disable-next-line no-console
    console.log('doc pages:', paired.document.pages(), 'doc nodes:', paired.document.nodes().map((n) => [n.pageId, n.properties.name]));
    expect(paired.document.pages().map((p) => p.name)).toEqual(['Page 1', 'Made In Figma']);
    expect(paired.document.nodes().map((n) => n.properties.name)).toContain('Box');
  });

  it('a page reordered in figma reaches Crystal', async () => {
    paired = await pairFigma({ figmaSeed: (fake) => void fake.makePage('fig-2', 'Second') });
    expect(paired.document.pages().map((p) => p.name)).toEqual(['Page 1', 'Second']);
    const root = paired.figma.root as unknown as { children: { id: string; name: string }[] };
    const [first, ...rest] = root.children;
    root.children = [...rest, first!];
    paired.announce([change('PROPERTY_CHANGE', root.children[0]!.id, root.children[0], ['name'])]);
    await paired.settle();
    // eslint-disable-next-line no-console
    console.log('doc pages after figma reorder:', paired.document.pages().map((p) => p.name));
  });
});

describe('probe: criterion 5 — is the CONTENT named on the plugin surface too', () => {
  it('names the page and its elements on both surfaces', async () => {
    paired = await pairFigma();
    const surface = paired.figma.figma as unknown as { createPage: () => never };
    const original = surface.createPage;
    surface.createPage = () => {
      throw new Error('Cannot create a page: this file is on the Starter plan');
    };
    paired.document.add(documentNode('doc-sketch', { pageId: 'doc-fourth', properties: { name: 'Sketch' } }));
    paired.document.addPage('doc-fourth', 'Explorations');
    await paired.settle();
    surface.createPage = original;

    const status = paired.statuses().join('\n');
    // eslint-disable-next-line no-console
    console.log('PLUGIN STATUS:\n', paired.statuses().at(-1));
    expect(status, 'the page should be named on the plugin surface').toContain('Explorations');
    expect(status, 'its CONTENT should be named on the plugin surface too').toContain('Sketch');
  });
});
