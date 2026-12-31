import type { TokenType } from '@repo/engine/tokens';
import type { ApplyMenuNode } from '../../shared/components/buildApplyMenu';
import type { EffectiveTokenEntry } from '../domain/effectiveTokens';

export type ApplyMenuItem = Extract<ApplyMenuNode, { kind: 'item' }>;

export interface TokenSetOption {
  readonly id: string;
  readonly name: string;
}

/** Everything a pill can ask for. The view decides what each one does. */
export interface TokenPillActions {
  readonly apply: (entry: EffectiveTokenEntry) => void;
  readonly applyTo: (entry: EffectiveTokenEntry, item: ApplyMenuItem) => void;
  readonly unbind: (entry: EffectiveTokenEntry) => void;
  readonly edit: (
    entry: EffectiveTokenEntry,
    anchor: DOMRect,
    trigger: HTMLElement | null,
  ) => void;
  readonly duplicate: (entry: EffectiveTokenEntry) => void;
  readonly moveTo: (entry: EffectiveTokenEntry, setId: string) => void;
  readonly remove: (entry: EffectiveTokenEntry) => void;
  readonly copyName: (entry: EffectiveTokenEntry) => void;
}

/** The same for a pill of the list, whose plain press depends on the selection. */
export interface TokenListPillActions extends TokenPillActions {
  readonly hasSelection: () => boolean;
}

export interface TokenCreateRequest {
  readonly type: TokenType | null;
  readonly prefix: string | null;
  readonly anchor: DOMRect;
  readonly trigger: HTMLElement;
}

export interface TokenGroupActions {
  readonly rename: (
    setId: string,
    oldPrefix: string,
    newPrefix: string,
  ) => Promise<boolean>;
  readonly duplicate: (setId: string, prefix: string) => void;
  readonly remove: (setId: string, prefix: string) => void;
}
