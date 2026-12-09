import {
  createStandaloneTextFragment,
  textFragmentToPmJson,
  type TextDocJson,
} from '../../nodes/text/textDocFragment';
import type {
  BaseNode,
  NodeComponents,
  TextComponent,
} from '../../nodes/types';
import type { SourceImportIR, SourceImportPage } from './types';

/**
 * A {@link SourceImportIR} that survives a structured clone, so an importer
 * can build it on another thread. A text body is a `Y.XmlFragment`, which
 * cannot be cloned; it travels as its ProseMirror JSON. Everything else is
 * plain data, Maps and byte arrays.
 */
export interface SourceImportIRTransfer extends Omit<SourceImportIR, 'pages'> {
  readonly pages: readonly SourceImportPageTransfer[];
}

export interface SourceImportPageTransfer extends Omit<
  SourceImportPage,
  'nodes'
> {
  readonly nodes: readonly SourceImportNodeTransfer[];
}

/** A node whose text body, if any, is ProseMirror JSON. */
export type SourceImportNodeTransfer = Omit<BaseNode, 'components'> & {
  readonly components: Omit<NodeComponents, 'text'> & {
    readonly text?: Omit<TextComponent, 'doc'> & { readonly doc: TextDocJson };
  };
};

/**
 * The IR in its transferable form, plus the byte buffers (assets, fonts) to
 * hand over with it instead of copying. Each buffer is listed once.
 */
export function encodeSourceIRTransfer(ir: SourceImportIR): {
  readonly ir: SourceImportIRTransfer;
  readonly transfer: ArrayBuffer[];
} {
  const pages = ir.pages.map((page) => ({
    ...page,
    nodes: page.nodes.map(encodeNode),
  }));
  const buffers = new Set<ArrayBuffer>();
  const add = (bytes: Uint8Array) => {
    if (bytes.buffer instanceof ArrayBuffer) buffers.add(bytes.buffer);
  };
  for (const bytes of ir.assets.values()) add(bytes);
  for (const font of ir.fonts ?? []) add(font.bytes);
  return { ir: { ...ir, pages }, transfer: [...buffers] };
}

function encodeNode(node: BaseNode): SourceImportNodeTransfer {
  const text = node.components.text;
  if (!text) return node as SourceImportNodeTransfer;
  return {
    ...node,
    components: {
      ...node.components,
      text: { ...text, doc: textFragmentToPmJson(text.doc) },
    },
  };
}

/** Text bodies rebuilt per step; plain nodes are free. */
const REVIVE_STEP_TEXTS = 2;

/**
 * The IR back from its transferable form, in steps: a text body is rebuilt
 * as a standalone fragment, which takes long enough that a large page should
 * be spread over several turns. Drive it to completion for the IR.
 */
export function* reviveSourceIRSteps(
  transfer: SourceImportIRTransfer,
): Generator<void, SourceImportIR, void> {
  const pages: SourceImportPage[] = [];
  let rebuilt = 0;
  for (const page of transfer.pages) {
    const nodes: BaseNode[] = [];
    for (const node of page.nodes) {
      const text = node.components.text;
      if (!text) {
        nodes.push(node as BaseNode);
        continue;
      }
      nodes.push({
        ...node,
        components: {
          ...node.components,
          text: { ...text, doc: createStandaloneTextFragment(text.doc) },
        },
      } as BaseNode);
      if (++rebuilt % REVIVE_STEP_TEXTS === 0) yield;
    }
    pages.push({ ...page, nodes });
  }
  return { ...transfer, pages };
}

/** {@link reviveSourceIRSteps} in one go. */
export function reviveSourceIR(
  transfer: SourceImportIRTransfer,
): SourceImportIR {
  const steps = reviveSourceIRSteps(transfer);
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}
