import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { serializeNodesToHtml } from '../../src/html-export';
import type { ImageCropTransform } from '../../src/nodes/types';

// Resolve percentage image geometry from the emitted DOM. The source is square,
// so the previous centered cover fallback samples its entire unit square.
function sampledCorners(html: string) {
  const image = [...html.matchAll(/<img\b[^>]*style="([^"]*)"/g)].at(-1);
  const css = Object.fromEntries(
    (image?.[1] ?? '').split(';').map((rule) => rule.split(':')),
  );
  const width = Number.parseFloat(css.width ?? '100');
  const height = Number.parseFloat(css.height ?? '100');
  const left = Number.parseFloat(css.left ?? '0');
  const top = Number.parseFloat(css.top ?? '0');
  const rounded = (value: number) => Number(value.toFixed(6));
  return {
    left: rounded(-left / width),
    top: rounded(-top / height),
    right: rounded((100 - left) / width),
    bottom: rounded((100 - top) / height),
  };
}
function exportCrop(crop: ImageCropTransform | undefined, paint: boolean) {
  const graph = createStandaloneSceneGraph();
  const components = paint
    ? {
        fills: {
          fills: [
            {
              id: 'crop',
              visible: true,
              opacity: 0.5,
              blendMode: 'normal' as const,
              paint: {
                type: 'image' as const,
                imageHash: 'square',
                scaleMode: 'crop' as const,
                ...(crop
                  ? {
                      cropTransform: [...crop] as [
                        number,
                        number,
                        number,
                        number,
                        number,
                        number,
                      ],
                    }
                  : {}),
              },
            },
          ],
        },
      }
    : { image: { src: 'square', fit: 'crop' as const, cropTransform: crop } };
  const node = createNode(paint ? 'rect' : 'image', {
    transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    ...components,
  });
  graph.addNode(node);
  const result = serializeNodesToHtml(graph, [node.id], {
    resources: { image: () => 'data:image/png;base64,iVBORw==' },
  });
  if (!result.ok) throw new Error('Export failed');
  return result;
}
describe('HTML image crop sampling', () => {
  it.each([false, true])(
    'samples the authored normalized crop for paint=%s',
    (paint) => {
      const result = exportCrop([0.25, 0, 0.5, 0, 0.375, 0.5], paint);
      expect(sampledCorners(result.html)).toEqual({
        left: 0.5,
        top: 0.5,
        right: 0.75,
        bottom: 0.875,
      });
      expect(result.warnings).toEqual([]);
    },
  );
  it.each([false, true])(
    'stretches the full source for identity crop paint=%s',
    (paint) => {
      expect(sampledCorners(exportCrop(undefined, paint).html)).toEqual({
        left: 0,
        top: 0,
        right: 1,
        bottom: 1,
      });
    },
  );
  it('clamps partially out-of-source crop bounds like native image sampling', () => {
    const result = exportCrop([1, 0, -0.5, 0, 1, 0.5], false);
    expect(sampledCorners(result.html)).toEqual({
      left: 0,
      top: 0.5,
      right: 0.5,
      bottom: 1,
    });
  });
});
