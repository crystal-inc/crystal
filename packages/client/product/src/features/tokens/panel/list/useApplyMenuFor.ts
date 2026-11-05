import { useMemo } from 'react';
import { compatibleTargetsForToken, type TokenType } from '@repo/engine/tokens';
import type { BaseNode } from '@repo/engine/nodes';
import { useTokenTargetSelection } from '../../shared/hooks/useTokenTargetSelection';
import {
  buildApplyMenu,
  type ApplyMenuNode,
} from '../../shared/components/buildApplyMenu';

type ApplyMenuLookup = (type: TokenType) => readonly ApplyMenuNode[];

const NO_MENU: readonly ApplyMenuNode[] = [];
const NO_LOOKUP: ApplyMenuLookup = () => NO_MENU;

/**
 * A per-type "Apply to …" lookup for one reference node, building each type's
 * menu lazily at most once. Scoped to that node snapshot: the memo is dropped
 * with the lookup, so it is not a lifecycle cache.
 */
function createApplyMenuLookup(node: BaseNode): ApplyMenuLookup {
  const byType = new Map<TokenType, readonly ApplyMenuNode[]>();
  return (type) => {
    let menu = byType.get(type);
    if (menu === undefined) {
      menu = buildApplyMenu(type, compatibleTargetsForToken(node, type));
      byType.set(type, menu);
    }
    return menu;
  };
}

/**
 * The "Apply to …" entries per Token type for the current selection. Uses the
 * first selected node as the reference, as the retired `TokenRow` did;
 * applying still covers the whole selection.
 */
export function useApplyMenuFor(): ApplyMenuLookup {
  const targets = useTokenTargetSelection();
  const node = targets[0]?.node;
  return useMemo(
    () => (node === undefined ? NO_LOOKUP : createApplyMenuLookup(node)),
    [node],
  );
}
