import type { WorkspaceDoc } from '@repo/workspace';
import type { SceneGraphLike } from '@repo/engine/scene';
import { serializeNodeToSvg, type TextGeometryProvider } from '@repo/engine/svg-export';
import type { ExportNodeOptions, ExportPort } from '@glaze/universal-plugin/session';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { readEditorExportChannel, type RasterExportChannel } from '@/features/editor/core/engine/editorExportCapability';
import { createTextGeometryProvider } from '@/features/editor/core/operations/textGeometryProvider';

interface ExportPortDeps {
  getGraph(doc: WorkspaceDoc): SceneGraphLike;
  serializeSvg: typeof serializeNodeToSvg;
  createText(graph: SceneGraphLike): TextGeometryProvider;
  getRasterChannel(): RasterExportChannel | null;
}

const defaultDeps: ExportPortDeps = {
  getGraph(doc) {
    const activeId = useActivePageStore.getState().activePageId;
    const page = (activeId ? doc.getPage(activeId) : undefined) ?? doc.getPages()[0];
    if (!page) throw new Error('plugin export: workspace has no page');
    return page.sceneGraph;
  },
  serializeSvg: serializeNodeToSvg,
  createText: createTextGeometryProvider,
  getRasterChannel: readEditorExportChannel,
};

/** Host export bridge shared by Figma and Penpot session façades. */
export function createExportPort(doc: WorkspaceDoc, overrides: Partial<ExportPortDeps> = {}): ExportPort {
  const deps = { ...defaultDeps, ...overrides };
  return {
    async exportNode(id: string, opts: ExportNodeOptions): Promise<Uint8Array | string> {
      if (opts.format === 'svg') {
        const graph = deps.getGraph(doc);
        return deps.serializeSvg(graph, id, {
          text: deps.createText(graph),
          contentsOnly: opts.contentsOnly ?? true,
        }).svg;
      }

      const channel = deps.getRasterChannel();
      if (!channel) throw new Error(`plugin export: ${opts.format} renderer is unavailable`);
      const result = await channel.exportNode(id, {
        format: opts.format,
        scale: opts.scale ?? 1,
        ...(opts.quality !== undefined ? { quality: Math.round(Math.max(0, Math.min(1, opts.quality)) * 100) } : {}),
        contentsOnly: opts.contentsOnly ?? true,
      });
      if (!result.ok) {
        // Never-silent: the bounded channel names WHY (unavailable / cancelled /
        // resource-limit / failed) — surface it on the thrown plugin error.
        const reason = result.error.kind === 'resource-limit' ? `resource-limit (${result.error.limit})` : result.error.kind;
        throw new Error(`plugin export: ${opts.format} failed — ${reason}`);
      }
      return result.bytes;
    },
  };
}
