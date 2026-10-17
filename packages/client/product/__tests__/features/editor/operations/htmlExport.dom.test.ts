import { it, fc } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import { createNode, createStandaloneTextFragment } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { serializeNodesToHtml } from '@repo/engine/html-export';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { finalizeSourceImport } from '@repo/workspace/operations';
import { convertWebLayersToSourceIR } from '@repo/workspace/web-import';
import { sampleTree } from '@repo/workspace/web-import/testing';
import { createHtmlExportResources } from '@/features/html-export/createHtmlExportResources';

function parsed(html: string) {
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('HTML document semantics', () => {
  it.prop([
    fc.array(
      fc.oneof(
        fc.string({ maxLength: 30 }),
        fc.constantFrom(
          '</style><script>alert(1)</script>',
          '\\";background:url(https://evil.example)',
          '<img src=x onerror=alert(1)>',
          'Zażółć gęślą jaźń',
        ),
      ),
      { minLength: 1, maxLength: 4 },
    ),
  ])(
    'preserves arbitrary text/title as data without introducing markup',
    (parts) => {
      const value = parts.join(' ') || ' ';
      const graph = createStandaloneSceneGraph();
      const text = createNode('text', {
        text: {
          ...createNode('text').components.text!,
          doc: createStandaloneTextFragment({
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: value,
                    marks: [{ type: 'fontFamily', attrs: { value } }],
                  },
                ],
              },
            ],
          }),
        },
      });
      text.name = value;
      graph.addNode(text);
      const result = serializeNodesToHtml(graph, [text.id], {
        title: value,
        resources: {
          font: () => [{ dataUrl: 'data:font/ttf;base64,AAEAAA==' }],
        },
      });
      if (!result.ok) throw new Error(result.error.kind);
      const doc = parsed(result.html);
      expect(doc.querySelector('.crystal-text')!.textContent).toBe(value);
      expect(doc.title).toBe(value.replace(/\s+/g, ' ').trim());
      expect(doc.querySelectorAll('script,img,link')).toHaveLength(0);
      expect(doc.querySelectorAll('style')).toHaveLength(2);
      expect(doc.querySelector('style[data-crystal-look]')).not.toBeNull();
      expect(
        doc
          .querySelector('[data-crystal-name]')!
          .getAttribute('data-crystal-name'),
      ).toBe(value);
      expect(doc.querySelectorAll('[onerror],[onload]')).toHaveLength(0);
    },
  );

  it('exports the actual web-import pipeline back into standalone HTML', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    try {
      const ir = await convertWebLayersToSourceIR(sampleTree, {
        resolveFontFamily: () => 'Inter',
      });
      await finalizeSourceImport(doc, ir, { label: 'Import sample web page' });
      const graph = doc.getPages()[0]!.sceneGraph;
      const result = serializeNodesToHtml(graph, graph.getRootIds(), {
        resources: createHtmlExportResources(doc),
      });
      if (!result.ok) throw new Error(result.error.kind);
      const output = parsed(result.html);
      expect(output.querySelector('main')!.style.width).toBe('400px');
      expect(output.querySelector('.crystal-text')!.textContent).toBe(
        'Hello world',
      );
      expect(output.querySelector('img')!.getAttribute('src')).toMatch(
        /^data:image\/png;base64,/,
      );
      expect(output.querySelectorAll('[data-crystal-id]')).toHaveLength(3);
    } finally {
      await doc.destroy();
    }
  });
});

it('preserves a custom underline color on real HTML text', () => {
  const graph = createStandaloneSceneGraph();
  const node = createNode('text', {
    text: {
      ...createNode('text').components.text!,
      doc: createStandaloneTextFragment({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'Underline',
                marks: [
                  { type: 'textDecoration', attrs: { value: 'underline' } },
                  {
                    type: 'textDecorationColor',
                    attrs: { value: { r: 1, g: 0, b: 0, a: 0.5 } },
                  },
                ],
              },
            ],
          },
        ],
      }),
    },
  });
  graph.addNode(node);
  const result = serializeNodesToHtml(graph, [node.id]);
  if (!result.ok) throw new Error(result.error.kind);
  const span = parsed(result.html).querySelector(
    '.crystal-text span',
  )! as HTMLSpanElement;
  expect(span.style.textDecorationLine).toBe('underline');
  expect(span.style.textDecorationColor).toBe('rgba(255, 0, 0, 0.5)');
});
