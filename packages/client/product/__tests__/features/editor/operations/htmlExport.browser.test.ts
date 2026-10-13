import { describe, expect, it } from 'vitest';
import { createNode, createStandaloneTextFragment } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { serializeNodesToHtml } from '@repo/engine/html-export';

describe('HTML export in Chromium', () => {
  it('keeps explicit 12px line boxes in a 24px textbox', async () => {
    const graph = createStandaloneSceneGraph();
    const doc = createStandaloneTextFragment({
      type: 'doc',
      content: ['First', 'Second'].map((text) => ({
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text,
            marks: [
              { type: 'fontSize', attrs: { value: 12 } },
              {
                type: 'lineHeight',
                attrs: { value: { unit: 'px', value: 12 } },
              },
            ],
          },
        ],
      })),
    });
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 24, rotation: 0 },
      text: {
        ...createNode('text').components.text!,
        autoResize: 'fixed',
        doc,
      },
    });
    graph.addNode(node);
    const result = serializeNodesToHtml(graph, [node.id]);
    if (!result.ok) throw new Error(result.error.kind);
    const iframe = document.createElement('iframe');
    document.body.append(iframe);
    const loaded = new Promise<void>((resolve) => {
      iframe.onload = () => resolve();
    });
    iframe.srcdoc = result.html;
    await loaded;
    try {
      const paragraphs = iframe.contentDocument!.querySelectorAll('p');
      expect(paragraphs[0]!.getBoundingClientRect().height).toBeCloseTo(12, 1);
      expect(
        paragraphs[1]!.getBoundingClientRect().top -
          paragraphs[0]!.getBoundingClientRect().top,
      ).toBeCloseTo(12, 1);
      expect(iframe.contentDocument!.body.textContent).toBe('FirstSecond');
    } finally {
      iframe.remove();
    }
  });
});
