import type { WorkspaceDoc } from '@repo/workspace';
import type { SceneGraphLike } from '@repo/engine/scene';
import { resolveExportChannelTarget } from '@repo/engine/export';
import {
  serializeNodeToSvg,
  type TextGeometryProvider,
} from '@repo/engine/svg-export';
import type {
  ExportNodeOptions,
  ExportPort,
} from '@crystal/universal-plugin/session';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import {
  readEditorExportChannel,
  type RasterExportChannel,
} from '@/features/editor/core/engine/editorExportCapability';
import { createTextGeometryProvider } from '@/features/editor/core/operations/textGeometryProvider';
import { rasterExportLimits } from '@/features/editor/core/operations/exportPolicy';
import { svgExportSceneContext } from '@/features/editor/core/operations/svgExportSceneContext';

import { effectiveExportReader } from '@/features/editor/core/operations/effectiveExportReader';

interface ExportPortDeps {
  getGraph(doc: WorkspaceDoc): SceneGraphLike;
  serializeSvg: typeof serializeNodeToSvg;
  createText(graph: SceneGraphLike): TextGeometryProvider;
  getRasterChannel(): RasterExportChannel | null;
}

const defaultDeps: ExportPortDeps = {
  getGraph(doc) {
    const activeId = useActivePageStore.getState().activePageId;
    const page =
      (activeId ? doc.getPage(activeId) : undefined) ?? doc.getUserPages()[0];
    if (!page) throw new Error('plugin export: workspace has no page');
    return page.sceneGraph;
  },
  serializeSvg: serializeNodeToSvg,
  createText: createTextGeometryProvider,
  getRasterChannel: readEditorExportChannel,
};

export interface CreateExportPortOptions {
  signal?: AbortSignal;
  dependencies?: Partial<ExportPortDeps>;
}

/** Host export bridge shared by Figma and Penpot session façades. */
export function createExportPort(
  doc: WorkspaceDoc,
  options: CreateExportPortOptions = {},
): ExportPort {
  const deps = { ...defaultDeps, ...options.dependencies };
  return {
    async exportNode(
      id: string,
      opts: ExportNodeOptions,
    ): Promise<Uint8Array | string> {
      const canonicalGraph = deps.getGraph(doc);
      const graph = effectiveExportReader(doc, canonicalGraph);
      if (opts.format === 'svg') {
        const result = deps.serializeSvg(graph, id, {
          text: deps.createText(graph),
          contentsOnly: opts.contentsOnly ?? true,
          scene: svgExportSceneContext(doc, canonicalGraph),
        });
        if (!result.ok) {
          const reason =
            result.error.kind === 'resource-limit'
              ? `resource-limit (${result.error.limit})`
              : result.error.kind;
          throw new Error(`plugin export: svg failed; ${reason}`);
        }
        return result.svg;
      }

      const channel = deps.getRasterChannel();
      if (!channel)
        throw new Error(
          `plugin export: ${opts.format} renderer is unavailable`,
        );
      const requestedContentsOnly = opts.contentsOnly ?? true;
      const isRaster = opts.format === 'png' || opts.format === 'jpg';
      const resolved = resolveExportChannelTarget(
        graph,
        id,
        requestedContentsOnly,
        isRaster,
      );
      if (!resolved) throw new Error(`plugin export: node ${id} was not found`);
      const result = await channel.exportNode(id, {
        format: opts.format,
        scale: opts.scale ?? 1,
        ...(opts.quality !== undefined
          ? {
              quality: Math.round(Math.max(0, Math.min(1, opts.quality)) * 100),
            }
          : {}),
        contentsOnly: resolved.contentsOnly,
        ...(resolved.bounds === undefined ? {} : { bounds: resolved.bounds }),
        limits: rasterExportLimits(resolved.bounds, opts.scale ?? 1),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      });
      if (!result.ok) {
        // Never-silent: the bounded channel names WHY (unavailable / cancelled /
        // resource-limit / failed); surface it on the thrown plugin error.
        const reason =
          result.error.kind === 'resource-limit'
            ? `resource-limit (${result.error.limit})`
            : result.error.kind;
        throw new Error(`plugin export: ${opts.format} failed; ${reason}`);
      }
      return result.bytes;
    },
  };
}
