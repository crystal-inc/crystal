import {
  stageImageNodeAssets,
  validateSourceIR,
  type ImportWarning,
  type SourceImportIR,
} from '@repo/engine/import';
import type { BaseNode } from '@repo/engine/nodes';
import { flattenSvgSubtree, parseSvg } from '@repo/engine/svg-import';
import {
  decodeBrowserCapture,
  type BrowserCaptureOutcome,
} from './captureFromBrowser';

async function decodeSvg(
  content: string,
  name: string,
): Promise<SourceImportIR> {
  const { tree, skipReport } = await parseSvg(content);
  tree.name = name;
  const nodes: BaseNode[] = [];
  flattenSvgSubtree(tree, null, nodes);

  const { assets, imageNodeAssets, failures } = stageImageNodeAssets(nodes);
  const missingImages = new Set(failures.map(({ nodeId }) => nodeId));
  const warnings: ImportWarning[] = skipReport.skipped.map(
    ({ kind, count }) => ({
      nodeId: tree.id,
      feature: 'SVG import',
      reason: `SVG import could not preserve ${count} ${kind} element(s) or attributes.`,
    }),
  );
  for (const failure of failures) {
    warnings.push({
      nodeId: failure.nodeId,
      feature: 'asset',
      reason:
        failure.kind === 'non-data-url'
          ? 'An SVG image was omitted. Embed the original image as a data URL.'
          : 'An embedded SVG image could not be decoded.',
    });
  }

  return {
    assets,
    pages: [
      {
        meta: { name },
        nodes: nodes.filter(({ id }) => !missingImages.has(id)),
        rootIds: [tree.id],
        imageNodeAssets,
      },
    ],
    warnings,
  };
}

/** An image may be an original asset. A frame containing only images is not an editable view. */
function hasEditableContent(ir: SourceImportIR): boolean {
  return ir.pages.some((page) => {
    const roots = new Set(page.rootIds);
    return page.nodes.some(({ id, type, components }) => {
      if (type === 'text') return true;
      if (type === 'image' || type === 'group' || type === 'slice')
        return false;
      const fills = components.fills?.fills ?? [];
      if (type === 'frame')
        return (
          !roots.has(id) &&
          fills.some((fill) => fill.visible && fill.paint.type !== 'image')
        );
      return !fills.some((fill) => fill.visible && fill.paint.type === 'image');
    });
  });
}

/** Decode a renderer's exported layers without opening or loading the artifact as a document. */
export async function decodeCodeViewArtifact(
  artifact: { format: 'svg' | 'layers'; content: string },
  name: string,
): Promise<BrowserCaptureOutcome> {
  try {
    let result: BrowserCaptureOutcome;
    if (artifact.format === 'layers') {
      result = await decodeBrowserCapture(
        {
          ok: true,
          layerTree: JSON.parse(artifact.content),
          warnings: [],
        },
        name,
      );
    } else {
      const ir = await decodeSvg(artifact.content, name);
      if (!validateSourceIR(ir).ok)
        return {
          ok: false,
          message: 'The SVG could not be converted to valid layers.',
        };
      result = {
        ok: true,
        ir,
        name,
        warnings: ir.warnings.map(({ reason }) => reason),
      };
    }
    if (result.ok && !hasEditableContent(result.ir))
      return {
        ok: false,
        message:
          'The artifact contains no editable view content. Export text, shapes or paths from the source renderer.',
      };
    return result;
  } catch {
    return {
      ok: false,
      message: 'The view artifact is malformed or unsupported.',
    };
  }
}
