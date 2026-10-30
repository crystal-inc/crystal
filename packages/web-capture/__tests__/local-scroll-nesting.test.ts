import { afterAll, afterEach, expect, it } from 'vitest';
import type { Page } from 'playwright';
import type { WebImportLayerNode } from '@repo/api-contracts';
import { capturePage } from '../src';
import { closeBrowser, openPage } from './_chromium';
import { playwrightTestHost } from './_playwrightHost';
import { observeLocalScrollComponentScope } from '../src/pipeline/local-scroll-components';
import {
  discoverCaptureScrollRegions,
  restoreCaptureScrollRegions,
} from '../src/pipeline/scroll-regions';

const pages: Page[] = [];
afterEach(async () => {
  await Promise.all(pages.splice(0).map((page) => page.close()));
});
afterAll(closeBrowser);
const viewport = { width: 800, height: 600, pixelRatio: 1, fullHeight: true };
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const nodes = (node: WebImportLayerNode): WebImportLayerNode[] => [
  node,
  ...(node.kind === 'frame' ? node.children.flatMap(nodes) : []),
];

it('retains nested native facts and stable control references in every virtualized outer sample', async () => {
  const page = await openPage(`<!doctype html><style>
    body{margin:0;height:1000px}.outer{width:200px;height:150px;overflow:auto}.track{width:400px;height:150px}.label,.inner-wrap{position:sticky;left:0}.inner-wrap{width:100px}.inner{display:flex;width:100px;height:60px;overflow:auto}.inner>div{flex:none;width:100px}
    </style><section><div id="outer" class="outer"><div class="track"><div class="label">Outer 0</div><section class="inner-wrap"><button aria-current="false">First</button><button aria-current="true">Second</button><span class="counter">Current 1</span><div id="inner" class="inner"><div>Inner A<img src="${PNG}" width="20" height="20"></div><div>Inner B</div></div></section></div></div></section><script>
    const outer=document.querySelector('.outer'),inner=document.querySelector('.inner'),buttons=[...document.querySelectorAll('button')];inner.scrollLeft=100;outer.onscroll=()=>document.querySelector('.label').textContent='Outer '+Math.round(outer.scrollLeft/200);buttons.forEach((button,index)=>button.onclick=()=>{inner.scrollLeft=index*100;document.querySelector('.counter').textContent='Current '+index;buttons.forEach((b,i)=>b.setAttribute('aria-current',String(i===index)));});</script>`);
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  const outer = nodes(result.layerTree.root).find(
    (node) => node.interaction?.domId === 'outer',
  );
  if (outer?.kind !== 'frame') throw new Error('Expected outer frame');
  expect(outer.interaction?.scrollContainer?.controls).toEqual([]);
  expect(outer.interaction?.scrollContainer?.stops).toEqual([
    { left: 0, top: 0 },
    { left: 200, top: 0 },
  ]);
  expect(outer.children).toHaveLength(2);
  const origins: number[][] = [];
  const transportKeys: number[] = [];
  for (const sample of outer.children) {
    const inner = nodes(sample).find(
      (node) => node.interaction?.domId === 'inner',
    );
    const facts = inner?.interaction?.scrollContainer;
    expect(facts, sample.name).toMatchObject({
      left: 100,
      initialIndex: 1,
      stops: [
        { left: 0, top: 0 },
        { left: 100, top: 0 },
      ],
    });
    expect(facts?.controls, sample.name).toHaveLength(2);
    expect(
      nodes(inner!).flatMap((node) =>
        node.kind === 'text' ? [node.text.characters] : [],
      ),
    ).toEqual(['Inner A', 'Inner B']);
    const images = nodes(inner!).filter((node) => node.kind === 'image');
    expect(images).toHaveLength(1);
    for (const image of images)
      expect(
        result.layerTree.assets.some((asset) => asset.id === image.assetId),
      ).toBe(true);
    const byKey = new Map(
      nodes(sample).map((node) => [node.interaction?.sourceKey, node]),
    );
    origins.push(
      facts!.controls.map((control) => {
        const target = byKey.get(control.sourceKey);
        expect(target?.interaction?.originSourceKey).toBeTypeOf('number');
        transportKeys.push(control.sourceKey);
        return target!.interaction!.originSourceKey!;
      }),
    );
  }
  expect(origins[0]).toEqual(origins[1]);
  expect(new Set(transportKeys).size).toBe(4);
  expect(
    await page.evaluate(() => ({
      outer: document.querySelector('#outer')!.scrollLeft,
      inner: document.querySelector('#inner')!.scrollLeft,
      selected: document.querySelector('[aria-current="true"]')?.textContent,
    })),
  ).toEqual({ outer: 0, inner: 100, selected: 'Second' });
});

it.each(['nested', 'sibling'] as const)(
  'does not bind another scroller’s dots to a %s scroller with no controls',
  async (placement) => {
    const inner =
      '<div id="inner" class="inner"><div>Inner A</div><div>Inner B</div></div>';
    const page = await openPage(`<!doctype html><style>
      body{margin:0;height:1000px}.outer{display:flex;width:200px;height:150px;overflow:auto}.outer>div{flex:none;width:200px}.inner{display:flex;width:100px;height:60px;overflow:auto}.inner>div{flex:none;width:100px}
      </style><section><button aria-current="true">One</button><button aria-current="false">Two</button><div id="outer" class="outer"><div>${placement === 'nested' ? inner : 'Outer A'}</div><div>Outer B</div></div>${placement === 'sibling' ? inner : ''}</section><script>
      const outer=document.querySelector('.outer'),buttons=[...document.querySelectorAll('button')];document.querySelector('.inner').scrollLeft=100;buttons.forEach((button,index)=>button.onclick=()=>{outer.scrollLeft=index*200;buttons.forEach((b,i)=>b.setAttribute('aria-current',String(i===index)));});</script>`);
    pages.push(page);
    const result = await capturePage(playwrightTestHost(page), { viewport });
    const all = nodes(result.layerTree.root);
    expect(
      all.find((node) => node.interaction?.domId === 'outer')?.interaction
        ?.scrollContainer?.controls,
    ).toHaveLength(2);
    expect(
      all.find((node) => node.interaction?.domId === 'inner')?.interaction
        ?.scrollContainer,
    ).toMatchObject({
      left: 100,
      initialIndex: 1,
      controls: [],
      stops: [
        { left: 0, top: 0 },
        { left: 100, top: 0 },
      ],
    });
  },
);

it('observes native owners and local controls in an open shadow tree without replacing the page registry', async () => {
  const page = await openPage(
    '<div id="scope"></div><div style="width:150px;height:60px;overflow:auto"><div style="width:300px">Outside</div></div>',
  );
  pages.push(page);
  await page.evaluate(() => {
    const root = document
      .querySelector('#scope')!
      .attachShadow({ mode: 'open' });
    root.innerHTML = `<style>.port{display:flex;width:100px;height:60px;overflow:auto}.port>div{flex:none;width:100px}</style><section><button aria-current="false">First</button><button aria-current="true">Second</button><div class="port"><div>A</div><div>B</div></div></section>`;
    const port = root.querySelector<HTMLElement>('.port')!;
    const buttons = [...root.querySelectorAll('button')];
    port.scrollLeft = 100;
    buttons.forEach(
      (button, index) =>
        (button.onclick = () => {
          port.scrollLeft = index * 100;
          buttons.forEach((candidate, at) =>
            candidate.setAttribute('aria-current', String(at === index)),
          );
        }),
    );
  });
  const host = playwrightTestHost(page);
  const stateKey = host.newStateKey(),
    rootKey = `${stateKey}_scope`;
  await discoverCaptureScrollRegions(host, stateKey, 20000);
  await host.evaluate(
    ({ rootKey }) => {
      (globalThis as unknown as Record<string, unknown>)[rootKey] =
        document.querySelector('#scope');
    },
    { rootKey },
  );
  const registry = () =>
    host.evaluate(
      ({ stateKey }) => {
        const state = globalThis as unknown as Record<string, unknown>;
        return (state[stateKey] as { el: HTMLElement }[]).map(
          ({ el }) => el.outerHTML,
        );
      },
      { stateKey },
    );
  const before = await registry();
  try {
    const scoped = await observeLocalScrollComponentScope(
      host,
      stateKey,
      rootKey,
    );
    expect(scoped.discoveredCount).toBe(1);
    expect(scoped.components).toHaveLength(1);
    expect(scoped.components[0]!.facts).toMatchObject({
      left: 100,
      initialIndex: 1,
      stops: [
        { left: 0, top: 0 },
        { left: 100, top: 0 },
      ],
    });
    expect(scoped.components[0]!.facts.controls).toHaveLength(2);
    expect(await registry()).toEqual(before);
  } finally {
    await restoreCaptureScrollRegions(host, stateKey);
    await host.evaluate(
      ({ rootKey }) => {
        delete (globalThis as unknown as Record<string, unknown>)[rootKey];
      },
      { rootKey },
    );
  }
});
