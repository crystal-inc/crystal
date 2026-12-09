import { afterAll, describe, expect, it } from 'vitest';
import type { Page } from 'playwright';
import { serializeTwin, serializeNodesToHtml } from '@repo/engine/html-export';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createStandaloneTextFragment } from '../../engine/src/nodes/text/textDocFragment';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '@repo/engine/layout';
import { closeBrowser, openPage } from './_chromium';
import { closeWebKit, openWebKitPage } from './_webkit';

const engines: [
  string,
  (html: string) => Promise<Page>,
  () => Promise<void>,
][] = [
  ['Chromium', openPage, closeBrowser],
  ['WebKit', openWebKitPage, closeWebKit],
];

describe.each(engines)(
  'authored responsive preview (%s)',
  (_engine, open, close) => {
    afterAll(close);

    it('keeps nested Fill bounds, text Hug height and absolute constraints through a width round trip', async () => {
      const graph = createStandaloneSceneGraph();
      const root = createNode('frame', {
        transform: { x: 0, y: 0, width: 1200, height: 300 },
        children: {
          clipContent: true,
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            direction: 'vertical',
            sizing: { horizontal: 'fixed', vertical: 'hug' },
            padding: { top: 20, right: 20, bottom: 20, left: 20 },
          },
        },
      });
      graph.addNode(root);
      const column = createNode('frame', {
        transform: { x: 20, y: 20, width: 900, height: 200 },
        children: {
          clipContent: false,
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            direction: 'vertical',
            sizing: { horizontal: 'fixed', vertical: 'hug' },
          },
        },
        layoutChild: {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          sizing: { horizontal: 'fill', vertical: 'hug' },
          bounds: { horizontal: { min: 200, max: 900 }, vertical: {} },
        },
      });
      graph.addNode(column, root.id);
      const text = createNode('text', {
        transform: { x: 10, y: 10, width: 880, height: 180 },
        text: {
          ...createNode('text').components.text!,
          autoResize: 'auto-height',
          doc: createStandaloneTextFragment({
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: 'A responsive component keeps its content while the available width changes. '.repeat(
                      12,
                    ),
                  },
                ],
              },
            ],
          }),
        },
        layoutChild: {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          sizing: { horizontal: 'fill', vertical: 'hug' },
        },
      });
      graph.addNode(text, column.id);
      const overlay = createNode('rect', {
        transform: { x: 1160, y: 10, width: 30, height: 30 },
        constraints: { horizontal: 'max', vertical: 'min' },
        layoutChild: { ...DEFAULT_FLEX_ITEM_LAYOUT, participation: 'absolute' },
      });
      graph.addNode(overlay, root.id);
      const result = serializeTwin(graph, root.id, {
        viewport: { width: 1200, height: 700 },
      });
      if (!result.ok) throw new Error(result.error.kind);
      const page = await open('');
      await page.setViewportSize({ width: 1200, height: 700 });
      await page.setContent(result.html);
      await page.evaluate(() => document.fonts.ready);
      const box = (id: string) =>
        page.locator(`[data-crystal-id="${id}"]`).first().boundingBox();
      await expect.poll(async () => (await box(column.id))?.width).toBe(900);
      const wideHeight = (await box(text.id))!.height;
      for (const [width, columnWidth, textWidth] of [
        [800, 760, 740],
        [393, 353, 333],
        [1200, 900, 880],
      ]) {
        await page.setViewportSize({ width: width!, height: 700 });
        await expect
          .poll(async () => (await box(column.id))?.width)
          .toBe(columnWidth);
        await expect
          .poll(async () => (await box(text.id))?.width)
          .toBe(textWidth);
        await expect
          .poll(async () => (await box(overlay.id))?.x)
          .toBe(width! - 40);
        if (width === 393)
          await expect
            .poll(async () => (await box(text.id))!.height)
            .toBeGreaterThan(wideHeight);
      }
      await expect
        .poll(async () => (await box(text.id))!.height)
        .toBe(wideHeight);
      await page.close();
    });

    it.each(['focus', 'standalone'] as const)(
      'reflows an authored Wrap layout continuously in %s without restarting behavior',
      async (mode) => {
        const graph = createStandaloneSceneGraph();
        const root = createNode('frame', {
          transform: { x: 0, y: 0, width: 1200, height: 120 },
          children: {
            clipContent: true,
            flexLayout: {
              ...DEFAULT_FLEX_LAYOUT,
              wrap: true,
              sizing: { horizontal: 'fixed', vertical: 'hug' },
              padding: { top: 20, right: 20, bottom: 20, left: 20 },
            },
          },
          behavior: {
            entries: [
              {
                id: 'counter',
                kind: 'always',
                title: 'Counter',
                enabled: true,
                js: 'let count = 0; el.dataset.count = "0"; const click = () => el.dataset.count = String(++count); el.addEventListener("click", click); return () => el.removeEventListener("click", click);',
              },
            ],
          },
        });
        graph.addNode(root);
        const cards = [0, 1, 2].map((index) =>
          createNode('rect', {
            transform: { x: 20 + 390 * index, y: 20, width: 250, height: 80 },
            layoutChild: {
              ...DEFAULT_FLEX_ITEM_LAYOUT,
              sizing: { horizontal: 'fill', vertical: 'fixed' },
              wrapBasis: 250,
            },
          }),
        );
        for (const card of cards) graph.addNode(card, root.id);
        const before = structuredClone([...graph.getAllNodes().values()]);
        const result =
          mode === 'focus'
            ? serializeTwin(graph, root.id, {
                viewport: { width: 1200, height: 700 },
              })
            : serializeNodesToHtml(graph, [root.id], {
                layout: 'responsive',
                behavior: { host: 'standalone' },
              });
        if (!result.ok) throw new Error(result.error.kind);
        const page = await open('');
        await page.setViewportSize({ width: 1200, height: 700 });
        await page.setContent(result.html);
        const owner = page
          .locator(`[data-crystal-id="${root.id}"] > .crystal-body`)
          .first();
        await expect.poll(() => owner.getAttribute('data-count')).toBe('0');
        await page.mouse.click(30, 30);
        await expect.poll(() => owner.getAttribute('data-count')).toBe('1');
        for (const [width, cardWidth, lastY] of [
          [1200, 380, 20],
          [810, 250, 20],
          [809, 379.5, 110],
          [800, 375, 110],
          [393, 353, 200],
          [1200, 380, 20],
        ]) {
          await page.setViewportSize({ width: width!, height: 700 });
          await expect
            .poll(() => page.locator('main').evaluate((el) => el.clientWidth))
            .toBe(width);
          const first = page
            .locator(`[data-crystal-id="${cards[0]!.id}"]`)
            .first();
          await expect
            .poll(async () => (await first.boundingBox())?.width)
            .toBe(cardWidth);
          const last = page
            .locator(`[data-crystal-id="${cards[2]!.id}"]`)
            .first();
          await expect
            .poll(async () => (await last.boundingBox())?.y)
            .toBe(lastY);
          expect(await owner.getAttribute('data-count')).toBe('1');
        }
        expect([...graph.getAllNodes().values()]).toEqual(before);
        await page.close();
      },
    );
  },
);
