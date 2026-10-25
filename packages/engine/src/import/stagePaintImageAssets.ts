import type { BaseNode } from '../nodes/types';
import {
  cloneTextDocFragment,
  textFragmentToPmJson,
} from '../nodes/text/textDocFragment';
import { editDetachedTextBody } from '../nodes/text/textBody';
import {
  stageImageSource,
  type StageImageFailure,
} from './stageImageNodeAssets';

/** Stage image Fill handles in import drafts, preserving live source bodies. */
export function stagePaintImageAssets(source: readonly BaseNode[]): {
  nodes: BaseNode[];
  assets: Map<string, Uint8Array>;
  failures: StageImageFailure[];
} {
  const assets = new Map<string, Uint8Array>();
  const failures: StageImageFailure[] = [];
  const nodes = source.map((node): BaseNode => {
    const map = <T>(value: T): T => {
      if (Array.isArray(value)) {
        const result = value.map(map);
        return (
          result.every((item, index) => item === value[index]) ? value : result
        ) as T;
      }
      if (value === null || typeof value !== 'object') return value;
      const record = value as Record<string, unknown>;
      if (
        record.type === 'image' &&
        typeof record.imageHash === 'string' &&
        record.imageHash.startsWith('data:')
      ) {
        const hash = stageImageSource(record.imageHash, node, assets, failures);
        return (hash === null ? value : { ...record, imageHash: hash }) as T;
      }
      const entries = Object.entries(record).map(
        ([key, child]) => [key, map(child)] as const,
      );
      return (
        entries.every(([key, child]) => child === record[key])
          ? value
          : Object.fromEntries(entries)
      ) as T;
    };
    const fills = map(node.components.fills);
    const strokes = map(node.components.strokes);
    const instanceOverrides = map(node.components.instanceOverrides);
    let text = node.components.text;
    if (text) {
      const before = textFragmentToPmJson(text.doc);
      const after = map(before);
      if (after !== before) {
        const doc = cloneTextDocFragment(text.doc);
        editDetachedTextBody(doc, (body) => body.replaceContent(after));
        text = { ...text, doc };
      }
    }
    return {
      ...node,
      components: {
        ...node.components,
        fills,
        strokes,
        instanceOverrides,
        text,
      },
    };
  });
  return { nodes, assets, failures };
}
