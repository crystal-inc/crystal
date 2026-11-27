import { afterAll, afterEach, expect, it } from 'vitest';
import type { Page } from 'playwright';
import {
  CaptureControlChangedPageError,
  CaptureFailedError,
  capturePage,
} from '../src';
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

it.each([
  'hash-and-heading',
  'outside-heading',
  'outside-heading-microtask',
  'document-height',
  'document-scroll',
  'next-control',
] as const)(
  'rejects a control that changes global state (%s), while releasing probe state',
  async (change) => {
    const page = await openPage(`<!doctype html><style>
      body{margin:0;height:1400px}.cards{display:flex;width:200px;height:100px;overflow:auto}
      .cards>div{flex:none;width:200px}
      </style><h1>Original route</h1><section>
      <button type="button" aria-current="true">One</button><button type="button" aria-current="false">Two</button>
      <div class="cards"><div>A</div><div>B</div></div>
      ${change === 'next-control' ? '<button type="button" aria-label="Previous slide">Previous</button><button type="button" aria-label="Next slide">Next</button>' : ''}</section><script>
      const cards=document.querySelector('.cards'), buttons=[...document.querySelectorAll('[aria-current]')];
      window.originalTo=cards.scrollTo;window.originalBy=cards.scrollBy;
      buttons.forEach((button,index)=>button.onclick=()=>{
        cards.scrollLeft=index*200;
        buttons.forEach((b,i)=>b.setAttribute('aria-current',String(i===index)));
        if(index===1){
          const change=${JSON.stringify(change)};
          if(change==='hash-and-heading')location.hash='private-fragment';
          if(change==='hash-and-heading'||change==='outside-heading')document.querySelector('h1').textContent='Different route';
          if(change==='outside-heading-microtask')queueMicrotask(()=>document.querySelector('h1').textContent='Different route');
          if(change==='document-height')document.body.style.height='1600px';
          if(change==='document-scroll')scrollTo(0,80);
        }
      });
      if(${JSON.stringify(change)}==='next-control'){
        document.querySelector('[aria-label="Next slide"]').onclick=()=>document.querySelector('h1').textContent='Different route';
        document.querySelector('[aria-label="Previous slide"]').onclick=()=>cards.scrollLeft=0;
      }</script>`);
    pages.push(page);

    const failure: unknown = await capturePage(playwrightTestHost(page), {
      viewport,
    }).then(
      () => null,
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(CaptureFailedError);
    expect(failure).toBeInstanceOf(CaptureControlChangedPageError);
    expect(failure).toMatchObject({ code: 'CaptureFailed' });
    if (failure instanceof Error)
      expect(failure.message).not.toMatch(/private-fragment|Different route/);
    expect(
      await page.evaluate(() => {
        const cards = document.querySelector('.cards') as HTMLElement;
        const globals = globalThis as unknown as Record<string, unknown>;
        return {
          local: cards.scrollLeft,
          document: scrollY,
          methodsRestored:
            cards.scrollTo === globals.originalTo &&
            cards.scrollBy === globals.originalBy,
          ownTo: Object.hasOwn(cards, 'scrollTo'),
          ownBy: Object.hasOwn(cards, 'scrollBy'),
          temporaryKeys: Object.keys(globalThis).filter((key) =>
            /^__t\d+/.test(key),
          ),
        };
      }),
    ).toEqual({
      local: 0,
      document: 0,
      methodsRestored: true,
      ownTo: false,
      ownBy: false,
      temporaryKeys: [],
    });
  },
);

it('allows local virtualized content while an unrelated background timer updates the page', async () => {
  const page = await openPage(`<!doctype html><style>
    body{margin:0;height:1000px}.cards{width:200px;height:100px;overflow:auto}.track{width:400px}.label{position:sticky;left:0;width:100px}
    </style><h1>Live 0</h1><section>
    <button type="button" aria-current="true">One</button><button type="button" aria-current="false">Two</button>
    <div class="cards"><div class="track"><div class="label">Card 0</div></div></div></section><script>
    let tick=0;setInterval(()=>document.querySelector('h1').textContent='Live '+(++tick),5);
    const cards=document.querySelector('.cards'), buttons=[...document.querySelectorAll('button')];
    cards.onscroll=()=>document.querySelector('.label').textContent='Card '+Math.round(cards.scrollLeft/200);
    buttons.forEach((button,index)=>button.onclick=()=>{
      cards.scrollLeft=index*200;
      document.querySelector('.label').textContent='Card '+index;
      buttons.forEach((b,i)=>b.setAttribute('aria-current',String(i===index)));
    });</script>`);
  pages.push(page);

  const result = await capturePage(playwrightTestHost(page), { viewport });

  const serialized = JSON.stringify(result.layerTree);
  expect(serialized).toContain('Card 0');
  expect(serialized).toContain('Card 1');
  expect(await page.locator('.label').textContent()).toBe('Card 0');
  expect(await page.locator('h1').textContent()).not.toBe('Live 0');
});

it('discovers mounted root and descendant scrollers without replacing the page registry', async () => {
  const page = await openPage(`<!doctype html><style>
    body{margin:0}.outer{width:300px;height:140px;overflow:auto}.cards{display:flex;width:200px;height:60px;overflow:auto}.cards>div{flex:none;width:200px}
    </style><section id="scope" class="outer">${Array.from({ length: 5 }, (_, i) => `<div id="card${i}" class="cards"><div>A${i}</div><div>B${i}</div></div>`).join('')}</section>
    <div id="outside" class="cards"><div>Outside A</div><div>Outside B</div></div>`);
  pages.push(page);
  const host = playwrightTestHost(page),
    stateKey = host.newStateKey(),
    rootKey = `${stateKey}_scope`;
  await discoverCaptureScrollRegions(host, stateKey, 20000);
  await host.evaluate(
    ({ stateKey, rootKey }) => {
      const state = globalThis as unknown as Record<string, unknown>;
      state[rootKey] = document.querySelector('#scope');
      const identity = state[`${stateKey}_identity`] as {
        ids: WeakMap<Element, number>;
        next: number;
      };
      for (const element of [
        document.querySelector('#scope')!,
        document.querySelector('#outside')!,
      ])
        if (identity.ids.get(element) === undefined)
          identity.ids.set(element, identity.next++);
      (state[`${stateKey}_componentRoots`] as string[]).push(rootKey);
    },
    { stateKey, rootKey },
  );
  const registryIds = () =>
    host.evaluate(
      ({ stateKey }) => {
        const state = globalThis as unknown as Record<string, unknown>;
        return (state[stateKey] as { el: HTMLElement }[]).map(
          ({ el }) => el.id,
        );
      },
      { stateKey },
    );
  const before = await registryIds();
  try {
    const observed = await observeLocalScrollComponentScope(
      host,
      stateKey,
      rootKey,
    );
    expect(observed.discoveredCount).toBe(6);
    expect(observed.components).toHaveLength(4);
    const identities = await host.evaluate(
      ({ stateKey }) => {
        const state = globalThis as unknown as Record<string, unknown>;
        const identity = state[`${stateKey}_identity`] as {
          ids: WeakMap<Element, number>;
        };
        return {
          root: identity.ids.get(document.querySelector('#scope')!),
          outside: identity.ids.get(document.querySelector('#outside')!),
        };
      },
      { stateKey },
    );
    expect(
      observed.components.map((component) => component.sourceKey),
    ).toContain(identities.root);
    expect(
      observed.components.map((component) => component.sourceKey),
    ).not.toContain(identities.outside);
    expect(await registryIds()).toEqual(before);
  } finally {
    await restoreCaptureScrollRegions(host, stateKey);
  }
});

it('captures a page whose controls change it without clicking them when probing is off', async () => {
  const page = await openPage(`<!doctype html><style>
    body{margin:0;height:1400px}.cards{display:flex;width:200px;height:100px;overflow:auto}
    .cards>div{flex:none;width:200px}
    </style><h1>Original route</h1><section>
    <button type="button" aria-current="true">One</button><button type="button" aria-current="false">Two</button>
    <div class="cards"><div>A</div><div>B</div></div></section><script>
    const cards=document.querySelector('.cards'), buttons=[...document.querySelectorAll('[aria-current]')];
    window.clicks=0;
    buttons.forEach((button,index)=>button.onclick=()=>{
      window.clicks+=1;
      cards.scrollLeft=index*200;
      document.querySelector('h1').textContent='Different route';
    });</script>`);
  pages.push(page);

  const result = await capturePage(playwrightTestHost(page), {
    viewport,
    probeControls: false,
  });

  expect(result.layerTree.root).toBeDefined();
  expect(
    await page.evaluate(() => ({
      clicks: (globalThis as unknown as { clicks: number }).clicks,
      heading: document.querySelector('h1')!.textContent,
      local: (document.querySelector('.cards') as HTMLElement).scrollLeft,
    })),
  ).toEqual({ clicks: 0, heading: 'Original route', local: 0 });
});
