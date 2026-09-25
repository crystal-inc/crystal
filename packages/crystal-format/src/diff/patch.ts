import type { TokenSetStatus } from '@repo/engine/tokens';
import type { CrystalAttrs, CrystalNode, CrystalTextDoc, CrystalThemeGroup, CrystalToken, CrystalTokenSet } from '../model/types';

export type CrystalPatchOp =
  | { readonly op: 'baseFontSize'; readonly value: number }
  | { readonly op: 'page'; readonly action: 'add'; readonly id: string; readonly name: string; readonly index: number }
  | { readonly op: 'page'; readonly action: 'remove'; readonly id: string }
  | { readonly op: 'page'; readonly action: 'rename'; readonly id: string; readonly name: string }
  | { readonly op: 'add'; readonly node: CrystalNode; readonly index: number }
  | { readonly op: 'remove'; readonly id: string }
  | { readonly op: 'set'; readonly id: string; readonly attrs: CrystalAttrs; readonly unset: readonly string[] }
  | { readonly op: 'text'; readonly id: string; readonly doc: CrystalTextDoc }
  | { readonly op: 'move'; readonly id: string; readonly pageId: string; readonly parentId: string | null; readonly index: number }
  | { readonly op: 'reorder'; readonly pageId: string; readonly parentId: string | null; readonly order: readonly string[] }
  | { readonly op: 'tokenSet'; readonly action: 'add'; readonly set: CrystalTokenSet; readonly index: number }
  | { readonly op: 'tokenSet'; readonly action: 'remove'; readonly id: string }
  | { readonly op: 'tokenSet'; readonly action: 'update'; readonly id: string; readonly name?: string; readonly status?: TokenSetStatus }
  | { readonly op: 'token'; readonly action: 'set'; readonly setId: string; readonly token: CrystalToken }
  | { readonly op: 'token'; readonly action: 'remove'; readonly setId: string; readonly path: string }
  | { readonly op: 'themes'; readonly groups: readonly CrystalThemeGroup[] };

export type CrystalPatch = readonly CrystalPatchOp[];

/** Every node id an op creates, changes, moves or removes (for ownership and conflict bookkeeping). */
export function opNodeId(op: CrystalPatchOp): string | null {
  switch (op.op) {
    case 'add': return op.node.id;
    case 'remove': case 'set': case 'text': case 'move': return op.id;
    default: return null;
  }
}
