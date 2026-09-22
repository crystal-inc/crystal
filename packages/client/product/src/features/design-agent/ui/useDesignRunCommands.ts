import { useRef, useState } from 'react';
import type { RunCommandKindV1 } from '@repo/api-contracts';
import type {
  DesignRunCommandIntentV2,
  DesignRunSessionStateV2,
  DesignRunSessionV2,
} from '../runtime/designRunSession';
import type { DesignRunAllowedCommandsV2 } from './types';

export interface DesignRunCommandsV2 {
  /** The server's current allow-list; local availability can only narrow it. */
  readonly allowed: ReadonlySet<RunCommandKindV1>;
  /** A receipt is outstanding — every further command waits for it. */
  readonly commandsPending: boolean;
  /** A dispatched command's outcome is unknown; retry it before anything else. */
  readonly uncertainCommands: boolean;
  readonly commandDisabled: boolean;
  readonly commandFailure: string | null;
  dispatch(intent: DesignRunCommandIntentV2): Promise<boolean>;
  retryCommand(commandId: string): Promise<void>;
}

/**
 * ONE way to send a run command from any surface — the full panel and the
 * on-canvas review share it, so a command is gated, sent and its failure
 * worded identically wherever the user pressed the button.
 */
export function useDesignRunCommands(
  session: DesignRunSessionV2,
  state: DesignRunSessionStateV2,
  allowedCommands: DesignRunAllowedCommandsV2,
): DesignRunCommandsV2 {
  const [commandFailure, setCommandFailure] = useState<string | null>(null);
  const dispatching = useRef(false);
  const allowed = new Set<RunCommandKindV1>(allowedCommands);
  const commandsPending = state.pendingCommandIds.length > 0;
  const uncertainCommands = state.retryableCommandIds.length > 0;
  const commandDisabled = commandsPending || uncertainCommands;

  const dispatch = async (
    intent: DesignRunCommandIntentV2,
  ): Promise<boolean> => {
    if (
      dispatching.current ||
      commandDisabled ||
      state.runId !== session.getState().runId
    )
      return false;
    if (
      !allowed.has(intent.kind) ||
      !session.commandAvailability(intent).enabled
    ) {
      setCommandFailure(
        'This action is no longer available. Review the latest design before trying again.',
      );
      return false;
    }
    dispatching.current = true;
    setCommandFailure(null);
    try {
      const receipt = await session.dispatchCommand(intent);
      if (!receipt.accepted) {
        setCommandFailure(
          'This action was rejected. Review the latest design and try again.',
        );
      }
      return receipt.accepted;
    } catch {
      setCommandFailure(
        session.getState().retryableCommandIds.length > 0
          ? 'The response was interrupted. Retry the pending request to check its result.'
          : 'This action could not be sent. Review the latest design and try again.',
      );
      return false;
    } finally {
      dispatching.current = false;
    }
  };

  const retryCommand = async (commandId: string): Promise<void> => {
    if (dispatching.current || commandsPending) return;
    dispatching.current = true;
    setCommandFailure(null);
    try {
      const receipt = await session.retryCommand(commandId);
      if (!receipt.accepted)
        setCommandFailure(
          'This action was rejected. Review the latest design and try again.',
        );
    } catch {
      setCommandFailure(
        'The request could not be confirmed. You can safely retry.',
      );
    } finally {
      dispatching.current = false;
    }
  };

  return {
    allowed,
    commandsPending,
    uncertainCommands,
    commandDisabled,
    commandFailure,
    dispatch,
    retryCommand,
  };
}
