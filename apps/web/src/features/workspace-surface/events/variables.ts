import type { WorkspaceDoc } from '@repo/workspace';
import type { VariableChangedEvent, SubscriptionOptions } from '@repo/workspace/surface';
import type { VariableRecordChange } from '@repo/engine/variables';
import { makeStream } from '../internal/asyncStream';

export function createVariableEvents(doc: WorkspaceDoc) {
  return {
    variableChanged(opts: SubscriptionOptions = {}): AsyncIterable<VariableChangedEvent> {
      return makeStream<VariableChangedEvent>(opts.signal, (push) =>
        doc.variableStore.subscribe((change) => {
          for (const variableChange of change.variableChanges) {
            emitVariableChange(variableChange, push);
          }
        }),
      );
    },
  };
}

function emitVariableChange(
  change: VariableRecordChange,
  push: (event: VariableChangedEvent) => void,
): void {
  if (change.kind === 'added') {
    if (change.setId !== undefined && change.path !== undefined) {
      push(variableEvent(change.setId, change.path, 'added'));
    }
    return;
  }
  if (change.kind === 'removed') {
    if (change.previousSetId !== undefined && change.previousPath !== undefined) {
      push(variableEvent(change.previousSetId, change.previousPath, 'removed'));
    }
    return;
  }
  if (
    change.previousSetId !== change.setId ||
    change.previousPath !== change.path
  ) {
    if (change.previousSetId !== undefined && change.previousPath !== undefined) {
      push(variableEvent(change.previousSetId, change.previousPath, 'removed'));
    }
    if (change.setId !== undefined && change.path !== undefined) {
      push(variableEvent(change.setId, change.path, 'added'));
    }
    return;
  }
  if (change.setId !== undefined && change.path !== undefined) {
    push(variableEvent(change.setId, change.path, 'changed'));
  }
}

function variableEvent(
  setId: string,
  path: string,
  changeType: VariableChangedEvent['changeType'],
): VariableChangedEvent {
  return { kind: 'variableChanged', setId, path, changeType };
}
