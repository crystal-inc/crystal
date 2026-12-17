import { useMemo } from 'react';
import type { Contract } from '@repo/code-link/contract';
import { useOptionalWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useCodeLinkStore } from './codeLinkStore';

/**
 * How far a designer reaches with one attribute of a linked layer:
 * - `constant` — one literal decides it alone: changing it changes that line;
 * - `token` — a named constant decides it, here and wherever it is used;
 * - `shared` — one literal decides it and other layers too: changing it only
 *   here needs a new distinction in the code (work for an agent);
 * - `layout` — no literal decides it; the code's layout computes it.
 */
export type SourceReach = 'constant' | 'token' | 'shared' | 'layout';

export interface AttributeSource {
  readonly attr: string;
  readonly reach: SourceReach;
  /** `file:line` of the deciding literal, absent for layout */
  readonly where?: string;
  readonly raw?: string;
  readonly token?: string;
  /** other layers the same literal decides */
  readonly alsoDecides: number;
}

export function attributeSources(
  contract: Contract,
  nodeId: string,
): AttributeSource[] {
  const out: AttributeSource[] = [];
  for (const b of contract.bindings.filter((x) => x.node === nodeId)) {
    const others = new Set(
      contract.bindings
        .filter((x) => x.literal.id === b.literal.id && x.node !== nodeId)
        .map((x) => x.node),
    ).size;
    out.push({
      attr: b.attr,
      reach: b.token ? 'token' : others > 0 ? 'shared' : 'constant',
      where: `${b.literal.file}:${b.literal.line}`,
      raw: b.literal.raw + b.literal.unit,
      ...(b.token ? { token: b.token } : {}),
      alsoDecides: others,
    });
  }
  for (const u of contract.unbound.filter((x) => x.node === nodeId))
    out.push({ attr: u.attr, reach: 'layout', alsoDecides: 0 });
  return out;
}

/** The code behind one selected layer, if a linked project's contract knows it. */
export function useLayerSource(
  nodeId: string | null,
): { project: string; sources: AttributeSource[] } | null {
  const doc = useOptionalWorkspaceDoc();
  const links = useCodeLinkStore((s) => s.links);
  return useMemo(() => {
    if (!nodeId || !doc) return null;
    for (const [key, state] of Object.entries(links)) {
      if (!key.startsWith(doc.id + '/')) continue;
      const contract = state.contract;
      if (contract?.nodes[nodeId])
        return { project: key, sources: attributeSources(contract, nodeId) };
    }
    return null;
  }, [links, nodeId, doc]);
}
