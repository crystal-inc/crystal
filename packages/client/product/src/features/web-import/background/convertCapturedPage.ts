/**
 * The background task that turns a captured page into an import: decode the
 * capture answer (when it arrives raw from the RPC call), lower its layer
 * tree into the source IR, and hand the IR back in its transferable form with
 * every image and font buffer moved, not copied. The caller revives the text
 * bodies (`reviveSourceIRSteps`) in slices on its own thread.
 *
 * The worker imports this module: it must not import the runner
 * (`convertCapturedPageInBackground` is the caller's side).
 */
import type { CaptureResult } from '@repo/api-contracts';
import {
  encodeSourceIRTransfer,
  type SourceImportIRTransfer,
  type SourceImportNodeTransfer,
} from '@repo/engine/import';
import { convertWebLayersToSourceIR } from '@repo/workspace/web-import';
import { resolveAvailableFontFamily } from '@/features/editor/core/fonts/resolveFontFamily';
import { decodeRpcResponseBody } from '@/shared/api/decodeRpcResponseBody';
import { defineBackgroundTask } from '@/shared/background/backgroundTask';
import type { WebLayersCapture } from '../core/importWebPage';

export type CapturedPageSource =
  /** The capture RPC's undecoded answer (`callForRawResponseBody`). */
  | { readonly kind: 'rpc-body'; readonly bytes: ArrayBuffer }
  /** A capture already in memory (a device that captures pages itself). */
  | { readonly kind: 'capture'; readonly capture: WebLayersCapture };

export interface ConvertedCapturedPage {
  /** What the capture warned about. */
  readonly warnings: WebLayersCapture['warnings'];
  readonly ir: SourceImportIRTransfer;
}

/** A run of a page's nodes, sent ahead of the rest of the IR. */
export interface CapturedPageNodes {
  readonly page: number;
  readonly nodes: readonly SourceImportNodeTransfer[];
}

/**
 * Nodes per part: reading a part back costs the caller's thread about 10 µs
 * a node (measured on a 3.6k-node capture), so a part stays a couple of ms.
 */
const NODES_PER_PART = 200;

export const convertCapturedPageTask = defineBackgroundTask<
  CapturedPageSource,
  ConvertedCapturedPage,
  CapturedPageNodes
>({
  name: 'web-import/convert-captured-page',
  async run(source, { emit }) {
    const capture: WebLayersCapture =
      source.kind === 'rpc-body'
        ? (decodeRpcResponseBody(source.bytes) as CaptureResult)
        : source.capture;
    const ir = await convertWebLayersToSourceIR(capture.layerTree, {
      resolveFontFamily: resolveAvailableFontFamily,
    });
    const encoded = encodeSourceIRTransfer(ir);
    // The nodes go ahead in parts; the IR itself follows without them.
    encoded.ir.pages.forEach((page, index) => {
      for (let at = 0; at < page.nodes.length; at += NODES_PER_PART)
        emit({ page: index, nodes: page.nodes.slice(at, at + NODES_PER_PART) });
    });
    return {
      output: {
        warnings: capture.warnings.map((warning) => ({
          ...(warning.code === undefined ? {} : { code: warning.code }),
          message: warning.message,
        })),
        ir: {
          ...encoded.ir,
          pages: encoded.ir.pages.map((page) => ({ ...page, nodes: [] })),
        },
      },
      transfer: encoded.transfer,
    };
  },
});
