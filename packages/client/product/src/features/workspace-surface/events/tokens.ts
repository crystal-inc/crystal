import type { WorkspaceDoc } from '@repo/workspace';
import type {
  TokenChangedEvent,
  SubscriptionOptions,
} from '@repo/workspace/surface';
import type { TokenRecordChange } from '@repo/engine/tokens';
import { makeStream } from '../internal/asyncStream';

export function createTokenEvents(doc: WorkspaceDoc) {
  return {
    tokenChanged(
      opts: SubscriptionOptions = {},
    ): AsyncIterable<TokenChangedEvent> {
      return makeStream<TokenChangedEvent>(opts.signal, (push) =>
        doc.tokenStore.subscribe((change) => {
          for (const tokenChange of change.tokenChanges) {
            emitTokenChange(tokenChange, push);
          }
        }),
      );
    },
  };
}

function emitTokenChange(
  change: TokenRecordChange,
  push: (event: TokenChangedEvent) => void,
): void {
  if (change.kind === 'added') {
    if (change.setId !== undefined && change.path !== undefined) {
      push(tokenEvent(change.setId, change.path, 'added'));
    }
    return;
  }
  if (change.kind === 'removed') {
    if (
      change.previousSetId !== undefined &&
      change.previousPath !== undefined
    ) {
      push(tokenEvent(change.previousSetId, change.previousPath, 'removed'));
    }
    return;
  }
  if (
    change.previousSetId !== change.setId ||
    change.previousPath !== change.path
  ) {
    if (
      change.previousSetId !== undefined &&
      change.previousPath !== undefined
    ) {
      push(tokenEvent(change.previousSetId, change.previousPath, 'removed'));
    }
    if (change.setId !== undefined && change.path !== undefined) {
      push(tokenEvent(change.setId, change.path, 'added'));
    }
    return;
  }
  if (change.setId !== undefined && change.path !== undefined) {
    push(tokenEvent(change.setId, change.path, 'changed'));
  }
}

function tokenEvent(
  setId: string,
  path: string,
  changeType: TokenChangedEvent['changeType'],
): TokenChangedEvent {
  return { kind: 'tokenChanged', setId, path, changeType };
}
