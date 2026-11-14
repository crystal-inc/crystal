import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { syncEditorPanels, type PanelRectLike } from '../../src/components/editor-panel-sync';

// The REAL embed — the product's own captured DOM. The sync module drives
// exactly this document inside the hero iframe, so it is tested against the
// file verbatim rather than a hand-made fixture.
const embedHtml = fs.readFileSync(
  path.join(process.cwd(), 'public', 'editor-embed.html'),
  'utf8',
);

const openEmbed = () => new DOMParser().parseFromString(embedHtml, 'text/html');

const rect = (
  id: number,
  labelX: number,
  labelY: number,
  labelW: number,
  labelH: number,
): PanelRectLike => ({ id, labelX, labelY, labelW, labelH });

describe('syncEditorPanels', () => {
  it('drives the captured Layers panel: one real product row per rect, selection highlighted', () => {
    const doc = openEmbed();

    // No rects: the whole Layers panel stays hidden, the inspector too.
    const layersPanel = doc.querySelector<HTMLElement>(
      '[aria-labelledby="sidebar-layers-heading"]',
    )!;
    syncEditorPanels(doc, [], null, '#F2F3F5');
    expect(doc.querySelectorAll('[data-panel-rect-id]')).toHaveLength(0);
    expect(layersPanel.style.display).toBe('none');
    expect(doc.getElementById('canvas-inspector')?.style.display).toBe('none');

    syncEditorPanels(
      doc,
      [rect(1, 350, 250, 100, 100), rect(2, 60, 60, 160, 80)],
      2,
      '#F2F3F5',
    );
    const rows = doc.querySelectorAll<HTMLElement>('[data-panel-rect-id]');
    expect(rows).toHaveLength(2);
    expect(layersPanel.style.display).toBe('');
    // Rows are clones of the product's own treeitem markup — visible, even
    // though the captured template row is baked hidden.
    expect(rows[0]!.style.display).toBe('');
    expect(rows[0]!.textContent).toContain('Rectangle');
    expect(
      rows[0]!.querySelector('[role="treeitem"]')?.getAttribute('aria-selected'),
    ).toBe('false');
    expect(
      rows[1]!.querySelector('[role="treeitem"]')?.getAttribute('aria-selected'),
    ).toBe('true');
  });

  it('renames a layer row when the agent has turned its rect into an element', () => {
    const doc = openEmbed();
    syncEditorPanels(
      doc,
      [
        { ...rect(1, 0, 0, 320, 48), name: 'Button' },
        rect(2, 60, 60, 160, 80),
      ],
      null,
      '#F2F3F5',
    );
    const rows = doc.querySelectorAll<HTMLElement>('[data-panel-rect-id]');
    expect(rows[0]!.textContent).toContain('Button');
    expect(
      rows[0]!.querySelector('[role="treeitem"]')?.getAttribute('aria-label'),
    ).toBe('Button');
    // A plain rect keeps the captured row's own name.
    expect(rows[1]!.textContent).toContain('Rectangle');
  });

  it('fills the captured Inspector with the selected rect and the playground fill', () => {
    const doc = openEmbed();
    syncEditorPanels(doc, [rect(1, 350, 250, 120, 90)], 1, '#F2F3F5');

    const aside = doc.getElementById('canvas-inspector')!;
    expect(aside.style.display).toBe('');
    expect(aside.getAttribute('aria-hidden')).toBe('false');
    expect(
      aside.querySelector<HTMLInputElement>('input[aria-label="Width"]')?.value,
    ).toBe('120');
    expect(
      aside.querySelector<HTMLInputElement>('input[aria-label="Height"]')?.value,
    ).toBe('90');
    // X/Y are labelled by their <label> elements in the product markup.
    const xLabel = Array.from(aside.querySelectorAll('label')).find(
      (label) => label.textContent?.trim() === 'X',
    )!;
    expect(
      (doc.getElementById(xLabel.htmlFor) as HTMLInputElement).value,
    ).toBe('350');
    expect(
      aside.querySelector('button[aria-label="Fill 1 color"]')?.nextElementSibling
        ?.textContent,
    ).toBe('#F2F3F5');
  });
});
