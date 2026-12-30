import type { ReactNode } from 'react';
import { ContextMenu } from '@repo/ui-kit/overlays';
import type { ApplyMenuNode } from '../../shared/components/buildApplyMenu';
import type { EffectiveTokenEntry } from '../domain/effectiveTokens';
import { useTokenListMenus } from './TokenListMenus';
import type { TokenPillActions, TokenSetOption } from './types';

interface TokenPillMenuProps {
  readonly entry: EffectiveTokenEntry;
  readonly applyMenu: readonly ApplyMenuNode[];
  readonly moveTargets: readonly TokenSetOption[];
  readonly actions: TokenPillActions;
  /** Where the editor anchors when opened from the menu. */
  readonly anchor: () => DOMRect;
  readonly trigger: () => HTMLElement | null;
}

function renderApplyNode(
  node: ApplyMenuNode,
  entry: EffectiveTokenEntry,
  actions: TokenPillActions,
  keyPrefix: string,
): ReactNode {
  const key = `${keyPrefix}/${node.label}`;
  if (node.kind === 'sub') {
    return (
      <ContextMenu.Sub key={key}>
        <ContextMenu.SubTrigger>{node.label}</ContextMenu.SubTrigger>
        <ContextMenu.SubContent>
          {node.children.map((child) =>
            renderApplyNode(child, entry, actions, key),
          )}
        </ContextMenu.SubContent>
      </ContextMenu.Sub>
    );
  }
  // A plain string child keeps the row's typeahead label.
  return (
    <ContextMenu.Item key={key} onSelect={() => actions.applyTo(entry, node)}>
      {`Apply to ${node.label}`}
    </ContextMenu.Item>
  );
}

/** A pill's right-click menu: apply targets first, then the Token's own verbs. */
export function TokenPillMenu(props: TokenPillMenuProps) {
  return (
    <ContextMenu.Content>
      <TokenPillMenuItems {...props} />
    </ContextMenu.Content>
  );
}

/** The menu of a pill in the list, which reads the selection only once it opens. */
export function TokenListPillMenu(
  props: Omit<TokenPillMenuProps, 'applyMenu' | 'moveTargets'>,
) {
  return (
    <ContextMenu.Content>
      <TokenListPillMenuItems {...props} />
    </ContextMenu.Content>
  );
}

function TokenListPillMenuItems(
  props: Omit<TokenPillMenuProps, 'applyMenu' | 'moveTargets'>,
) {
  const { applyMenuFor, moveTargetsFor } = useTokenListMenus();
  return (
    <TokenPillMenuItems
      {...props}
      applyMenu={applyMenuFor(props.entry.token.type)}
      moveTargets={moveTargetsFor(props.entry.setId)}
    />
  );
}

function TokenPillMenuItems({
  entry,
  applyMenu,
  moveTargets,
  actions,
  anchor,
  trigger,
}: TokenPillMenuProps) {
  return (
    <>
      {entry.applicable && applyMenu.length > 0 ? (
        <>
          {applyMenu.map((node) =>
            renderApplyNode(node, entry, actions, 'apply'),
          )}
          <ContextMenu.Separator />
        </>
      ) : null}
      <ContextMenu.Item
        onSelect={() => actions.edit(entry, anchor(), trigger())}
      >
        Edit
      </ContextMenu.Item>
      <ContextMenu.Item onSelect={() => actions.duplicate(entry)}>
        Duplicate
      </ContextMenu.Item>
      <ContextMenu.Item onSelect={() => actions.copyName(entry)}>
        Copy name
      </ContextMenu.Item>
      {moveTargets.length > 0 ? (
        <ContextMenu.Sub>
          <ContextMenu.SubTrigger>Move to set</ContextMenu.SubTrigger>
          <ContextMenu.SubContent>
            {moveTargets.map((target) => (
              <ContextMenu.Item
                key={target.id}
                onSelect={() => actions.moveTo(entry, target.id)}
              >
                {target.name}
              </ContextMenu.Item>
            ))}
          </ContextMenu.SubContent>
        </ContextMenu.Sub>
      ) : null}
      <ContextMenu.Separator />
      <ContextMenu.Item destructive onSelect={() => actions.remove(entry)}>
        Delete
      </ContextMenu.Item>
    </>
  );
}
