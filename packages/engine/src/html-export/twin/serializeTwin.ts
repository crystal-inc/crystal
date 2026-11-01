import type { SceneGraphLike } from '../../scene/SceneGraphLike';
import { assembleHtmlDocument } from '../document';
import { number } from '../format';
import { buildHtmlDocument } from '../serialize';
import type { SerializeHtmlOptions } from '../types';
import type { TwinSerializationResult } from './types';

/**
 * The live twin of one frame: the responsive document the focus view loads,
 * and the patch that later updates swap into it without a reload. The patch
 * parts are read from the same build as the document, so applying a fresh
 * patch to a document of the same state changes nothing.
 *
 * Forces the responsive layout and the twin host (behavior stays on unless
 * `options.behavior.enabled` is false) and renders the frame alone: no
 * additional pages. The host owns viewport width; `viewport` supplies its
 * minimum height without freezing the responsive main at the initial width.
 */
export function serializeTwin(
  graph: SceneGraphLike,
  rootId: string,
  options: SerializeHtmlOptions & {
    readonly viewport?: { readonly width: number; readonly height: number };
  },
): TwinSerializationResult {
  const { viewport, ...rest } = options;
  const build = buildHtmlDocument(graph, [rootId], {
    ...rest,
    layout: 'responsive',
    behavior: { host: 'twin', enabled: options.behavior?.enabled ?? true },
  });
  if (!build.ok)
    return {
      ok: false,
      html: '',
      error: build.error,
      warnings: build.warnings,
    };
  const { parts } = build;
  const page = parts.pages[0]!;
  const sized = viewport
    ? {
        ...parts,
        pages: [
          {
            ...page,
            mainStyle: `min-height:${number(viewport.height)}px;${page.mainStyle}`,
          },
        ],
      }
    : parts;
  return {
    ok: true,
    html: assembleHtmlDocument(sized),
    patch: {
      bodyHtml: page.bodyHtml,
      lookCss: parts.lookCss,
      behaviorCss: parts.behaviorCss ?? '',
      model: page.model,
      entries: build.entries,
    },
    warnings: build.warnings,
  };
}
