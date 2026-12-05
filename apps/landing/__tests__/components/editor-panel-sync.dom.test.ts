import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { syncEditorPanels } from '../../src/components/editor-panel-sync';

// The playground drives this exact captured product DOM in its iframe.
const embedHtml = fs.readFileSync(
  path.join(process.cwd(), 'public', 'editor-embed.html'),
  'utf8',
);

it('syncs real layer rows and Inspector values as shapes are created, renamed and selected', () => {
  const doc = new DOMParser().parseFromString(embedHtml, 'text/html');
  const layers = doc.querySelector<HTMLElement>(
    '[aria-labelledby="sidebar-layers-heading"]',
  )!;
  const inspector = doc.getElementById('canvas-inspector')!;
  const getRows = () =>
    doc.querySelectorAll<HTMLElement>('[data-panel-rect-id]');
  const treeitem = (row: HTMLElement) =>
    row.querySelector('[role="treeitem"]')!;
  const first = { id: 1, labelX: 350, labelY: 250, labelW: 120, labelH: 90 };
  const second = { id: 2, labelX: 60, labelY: 60, labelW: 160, labelH: 80 };

  syncEditorPanels(doc, [], null, '#F2F3F5');
  expect(getRows()).toHaveLength(0);
  expect(layers.style.display).toBe('none');
  expect(inspector.style.display).toBe('none');

  syncEditorPanels(doc, [first, second], 2, '#F2F3F5');
  const rows = getRows();
  expect(rows).toHaveLength(2);
  expect(layers.style.display).toBe('');
  expect(rows[0]!.style.display).toBe('');
  expect(rows[0]!.textContent).toContain('Rectangle');
  expect(treeitem(rows[0]!).getAttribute('aria-selected')).toBe('false');
  expect(treeitem(rows[1]!).getAttribute('aria-selected')).toBe('true');
  expect(
    inspector.querySelector<HTMLInputElement>('input[aria-label="Width"]')
      ?.value,
  ).toBe('160');

  syncEditorPanels(doc, [{ ...first, name: 'Button' }, second], 1, '#F2F3F5');
  const renamed = getRows();
  expect(renamed).toHaveLength(2);
  expect(renamed[0]!.textContent).toContain('Button');
  expect(treeitem(renamed[0]!).getAttribute('aria-label')).toBe('Button');
  expect(treeitem(renamed[0]!).getAttribute('aria-selected')).toBe('true');
  expect(renamed[1]!.textContent).toContain('Rectangle');
  expect(treeitem(renamed[1]!).getAttribute('aria-selected')).toBe('false');
  expect(inspector.style.display).toBe('');
  expect(inspector.getAttribute('aria-hidden')).toBe('false');
  expect(
    inspector.querySelector<HTMLInputElement>('input[aria-label="Width"]')
      ?.value,
  ).toBe('120');
  expect(
    inspector.querySelector<HTMLInputElement>('input[aria-label="Height"]')
      ?.value,
  ).toBe('90');
  const x = Array.from(inspector.querySelectorAll('label')).find(
    (label) => label.textContent?.trim() === 'X',
  )!;
  expect((doc.getElementById(x.htmlFor) as HTMLInputElement).value).toBe('350');
  expect(
    inspector.querySelector('button[aria-label="Fill 1 color"]')
      ?.nextElementSibling?.textContent,
  ).toBe('#F2F3F5');
});
