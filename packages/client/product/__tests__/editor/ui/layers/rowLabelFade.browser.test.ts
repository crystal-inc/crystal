import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { page, userEvent } from 'vitest/browser';
import { expect, it } from 'vitest';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';
import { nodeSceneTarget } from '@repo/engine/scene';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { LayersProvider } from '@/features/editor/ui/layers/components/Provider';
import { LayersRow } from '@/features/editor/ui/layers/components/Row';
import '../../../_setup/clientHost';

it('lets layer names use the padlock and eye space until hover or keyboard focus', async () => {
  const sources: Record<string, string> = {
    tailwindcss: tailwindCss,
    './theme.css': themeCss,
    './preflight.css': preflightCss,
    './utilities.css': utilitiesCss,
  };
  const compiler = await compile(appCss, {
    loadStylesheet: async (id) => ({
      path: id,
      base: '',
      content: sources[id],
    }),
  });
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const nodes = [
    {
      ...createTestNode('rect'),
      name: 'A long layer name which overflows the width of the panel',
    },
    {
      ...createTestNode('frame'),
      name: 'A long parent layer name with a trailing disclosure button',
    },
    {
      ...createTestNode('rect', { appearance: { visible: false } }),
      name: 'Hidden layer',
    },
    {
      ...createTestNode('rect', { appearance: { locked: true } }),
      name: 'Locked layer',
    },
  ];
  const action = (row: Element, label: string) =>
    row.querySelector(`button[aria-label^="${label}"]`)!;
  const outside = document.createElement('button');
  outside.textContent = 'Outside layer list';
  const container = document.createElement('div');
  container.style.width = '220px';
  document.body.append(outside, container);
  const styles = document.createElement('style');
  document.head.append(styles);
  const root = createRoot(container);
  try {
    const documentProps = {
      value: doc,
      children: createElement(
        LayersProvider,
        null,
        nodes.map((node, index) =>
          createElement(LayersRow, {
            key: node.id,
            target: nodeSceneTarget(node.id),
            node,
            depth: 0,
            hasChildren: index === 1,
          }),
        ),
      ),
    };
    flushSync(() =>
      root.render(createElement(WorkspaceDocProvider, documentProps)),
    );
    styles.textContent = compiler.build(
      Array.from(container.querySelectorAll('[class]')).flatMap((element) => [
        ...element.classList,
      ]),
    );

    const rows = [...container.querySelectorAll('[role=treeitem]')];
    const outsideButton = page.getByRole('button', {
      name: 'Outside layer list',
    });
    await outsideButton.hover();
    for (const [index, row] of rows.slice(0, 2).entries()) {
      const name = row.querySelector('.overflow-fade-text')!;
      const eyeSlot = action(row, 'Hide layer').parentElement!;
      const lockSlot = action(row, 'Lock layer').parentElement!;
      const width = () => name.getBoundingClientRect().width;
      const idleWidth = width();
      expect(getComputedStyle(name).maskImage).toContain('linear-gradient');
      expect(getComputedStyle(name).textOverflow).toBe('clip');
      expect(eyeSlot.getBoundingClientRect().width).toBe(0);
      expect(lockSlot.getBoundingClientRect().width).toBe(0);

      const disclosure =
        index === 1 ? row.lastElementChild!.lastElementChild : null;
      const disclosureLeft = disclosure?.getBoundingClientRect().left;
      await page.getByRole('treeitem', { name: nodes[index]!.name }).hover();
      expect(eyeSlot.getBoundingClientRect().width).toBeGreaterThan(0);
      expect(lockSlot.getBoundingClientRect().width).toBeGreaterThan(0);
      expect(width()).toBeLessThan(idleWidth);
      expect(getComputedStyle(name).maskImage).toContain('linear-gradient');
      expect(disclosure?.getBoundingClientRect().left).toBe(disclosureLeft);

      await outsideButton.hover();
      expect(width()).toBe(idleWidth);
    }
    // A hidden layer keeps its crossed eye, a locked one its padlock.
    expect(
      action(rows[2]!, 'Show layer').getBoundingClientRect().width,
    ).toBeGreaterThan(0);
    expect(
      action(rows[3]!, 'Unlock layer').getBoundingClientRect().width,
    ).toBeGreaterThan(0);

    await outsideButton.click();
    await userEvent.tab();
    expect(document.activeElement).toBe(rows[0]);
    await userEvent.tab();
    expect(document.activeElement).toBe(action(rows[0]!, 'Lock layer'));
    await expect
      .element(page.getByText('Lock layer', { exact: true }))
      .toBeVisible();
    await userEvent.tab();
    expect(document.activeElement).toBe(action(rows[0]!, 'Hide layer'));
    await expect
      .element(page.getByText('Hide layer', { exact: true }))
      .toBeVisible();
  } finally {
    root.unmount();
    styles.remove();
    container.remove();
    outside.remove();
  }
});
