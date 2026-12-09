/**
 * The background task that turns a captured page into an import: decode the
 * capture answer (when it arrives raw from the RPC call), check a layer tree
 * a device captured itself against the contract, bring its images to formats
 * the render engine decodes (`prepareCapturedImages`), lower the tree into the
 * source IR, and hand the IR back in its transferable form with every image
 * and font buffer moved, not copied (`sendSourceIR`). The caller revives the
 * text bodies (`reviveSourceIRSteps`) in slices on its own thread.
 *
 * The worker imports this module: it must not import the runner
 * (`convertCapturedPageInBackground` is the caller's side).
 */
import {
  WebImportLayerTreeSchema,
  type CaptureResult,
} from '@repo/api-contracts';
import {
  validateSourceIR,
  type SourceImportIR,
  type SourceImportIRTransfer,
} from '@repo/engine/import';
import { convertWebLayersToSourceIR } from '@repo/workspace/web-import';
import { resolveAvailableFontFamily } from '@/features/editor/core/fonts/resolveFontFamily';
import { decodeRpcResponseBody } from '@/shared/api/decodeRpcResponseBody';
import { defineBackgroundTask } from '@/shared/background/backgroundTask';
import {
  sendSourceIR,
  type SourceIRNodesPart,
} from '@/shared/background/sourceIRParts';
import type { WebLayersCapture } from '../core/importWebPage';
import { prepareCapturedImages } from './prepareCapturedImages';

export type CapturedPageSource =
  /** The capture RPC's undecoded answer (`callForRawResponseBody`). */
  | { readonly kind: 'rpc-body'; readonly bytes: ArrayBuffer }
  /** A capture already in memory and checked against the contract. */
  | { readonly kind: 'capture'; readonly capture: WebLayersCapture }
  /**
   * What this device's own capture answered (`BrowserHost.capturePage`), not
   * yet checked: its tree is held to `WebImportLayerTreeSchema` here.
   */
  | {
      readonly kind: 'device-capture';
      readonly layerTree: unknown;
      readonly warnings: readonly unknown[];
    };

export interface ConvertCapturedPageRequest {
  readonly source: CapturedPageSource;
  /** The name the IR's declared roots take (a browser capture's page or element). */
  readonly rootName?: string;
  /** Hold the IR to `validateSourceIR` and answer `source-ir` when it fails. */
  readonly validate?: boolean;
}

export interface ConvertedCapturedPage {
  /** What the capture warned about. */
  readonly warnings: WebLayersCapture['warnings'];
  readonly ir: SourceImportIRTransfer;
}

export type ConvertCapturedPageResult =
  | ({ readonly ok: true } & ConvertedCapturedPage)
  /** The device's tree broke the contract, or the IR failed validation. */
  | { readonly ok: false; readonly problem: 'layer-tree' | 'source-ir' };

export const convertCapturedPageTask = defineBackgroundTask<
  ConvertCapturedPageRequest,
  ConvertCapturedPageResult,
  SourceIRNodesPart
>({
  name: 'web-import/convert-captured-page',
  async run({ source, rootName, validate }, { emit, signal }) {
    let capture: WebLayersCapture;
    if (source.kind === 'rpc-body')
      capture = decodeRpcResponseBody(source.bytes) as CaptureResult;
    else if (source.kind === 'capture') capture = source.capture;
    else {
      const tree = WebImportLayerTreeSchema.safeParse(source.layerTree);
      if (!tree.success)
        return { output: { ok: false, problem: 'layer-tree' } };
      capture = {
        layerTree: tree.data,
        warnings: source.warnings.map(deviceCaptureWarning),
      };
    }
    const layerTree = await prepareCapturedImages(capture.layerTree, signal);
    const converted = await convertWebLayersToSourceIR(layerTree, {
      resolveFontFamily: resolveAvailableFontFamily,
    });
    const ir =
      rootName === undefined ? converted : renameRoots(converted, rootName);
    if (validate && !validateSourceIR(ir).ok)
      return { output: { ok: false, problem: 'source-ir' } };
    const sent = sendSourceIR(ir, emit);
    return {
      output: {
        ok: true,
        warnings: capture.warnings.map((warning) => ({
          ...(warning.code === undefined ? {} : { code: warning.code }),
          message: warning.message,
        })),
        ir: sent.ir,
      },
      transfer: sent.transfer,
    };
  },
});

/** A device capture's warning: an object with a code and message, or anything else as text. */
function deviceCaptureWarning(
  warning: unknown,
): WebLayersCapture['warnings'][number] {
  return {
    ...(typeof warning === 'object' &&
    warning !== null &&
    'code' in warning &&
    typeof warning.code === 'string'
      ? { code: warning.code }
      : {}),
    message:
      typeof warning === 'object' && warning !== null && 'message' in warning
        ? String(warning.message)
        : String(warning),
  };
}

/** Declared website roots take the capture name; editable component libraries keep theirs. */
function renameRoots(ir: SourceImportIR, name: string): SourceImportIR {
  const page = ir.pages[0];
  if (!page) return ir;
  const roots = new Set(page.rootIds);
  return {
    ...ir,
    pages: [
      {
        ...page,
        nodes: page.nodes.map((node) =>
          roots.has(node.id) ? { ...node, name } : node,
        ),
      },
      ...ir.pages.slice(1),
    ],
  };
}
