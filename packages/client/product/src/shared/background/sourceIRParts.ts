/**
 * A source IR handed back by a background task: its transferable form
 * (`encodeSourceIRTransfer`) with the byte buffers moved, and its nodes sent
 * ahead in parts, so the caller's thread reads them a part at a time instead
 * of the whole IR in one task, then rebuilds the text bodies in slices
 * (`receiveSourceIR`).
 *
 * The task side (`sendSourceIR`) runs in the worker; this module must not
 * import the runner.
 */
import {
  encodeSourceIRTransfer,
  reviveSourceIRSteps,
  type SourceImportIR,
  type SourceImportIRTransfer,
  type SourceImportNodeTransfer,
} from '@repo/engine/import';
import {
  runStepsInSlices,
  type WriteSlices,
} from '@repo/workspace/operations';

/** A run of a page's nodes, sent ahead of the rest of the IR. */
export interface SourceIRNodesPart {
  readonly page: number;
  readonly nodes: readonly SourceImportNodeTransfer[];
}

/**
 * Nodes per part: reading a part back costs the caller's thread about 10 µs
 * a node (measured on a 3.6k-node capture), so a part stays a couple of ms.
 */
const NODES_PER_PART = 200;

/**
 * In the task: emit the IR's nodes in parts and answer the rest of it, with
 * the buffers to move. The answered IR has no nodes; `receiveSourceIR` puts
 * them back.
 */
export function sendSourceIR(
  ir: SourceImportIR,
  emit: (part: SourceIRNodesPart) => void,
): { readonly ir: SourceImportIRTransfer; readonly transfer: ArrayBuffer[] } {
  const encoded = encodeSourceIRTransfer(ir);
  encoded.ir.pages.forEach((page, index) => {
    for (let at = 0; at < page.nodes.length; at += NODES_PER_PART)
      emit({ page: index, nodes: page.nodes.slice(at, at + NODES_PER_PART) });
  });
  return {
    ir: {
      ...encoded.ir,
      pages: encoded.ir.pages.map((page) => ({ ...page, nodes: [] })),
    },
    transfer: encoded.transfer,
  };
}

/**
 * On the caller's side: collect the parts, then put them back into the IR and
 * rebuild its text bodies in `slices`.
 */
export function receiveSourceIR(): {
  readonly onPart: (part: SourceIRNodesPart) => void;
  readonly revive: (
    ir: SourceImportIRTransfer,
    slices: Pick<WriteSlices, 'budgetMs' | 'yield'>,
  ) => Promise<SourceImportIR>;
} {
  const nodes: SourceImportNodeTransfer[][] = [];
  return {
    onPart: (part) => {
      (nodes[part.page] ??= []).push(...part.nodes);
    },
    revive: (ir, slices) =>
      runStepsInSlices(
        reviveSourceIRSteps({
          ...ir,
          pages: ir.pages.map((page, index) => ({
            ...page,
            nodes: nodes[index] ?? [],
          })),
        }),
        slices,
      ),
  };
}
