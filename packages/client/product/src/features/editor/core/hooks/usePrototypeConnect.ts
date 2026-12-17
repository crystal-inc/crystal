import { notify } from '@repo/ui-kit/feedback/notify';
import {
  connectPrototype,
  type PrototypeConnectInput,
  type PrototypeConnectResult,
} from '@/features/editor/core/operations/prototype/connectPrototype';
import { useWorkspaceCommand } from './useWorkspaceOperation';

/**
 * Connect a layer to a screen (or add Back / Close overlay), as a connection
 * dragged on the canvas does. Resolves to what was created, or `null` when it
 * was refused — a refusal is said out loud: the gesture has no panel to show
 * it in.
 */
export function usePrototypeConnect(): (
  input: PrototypeConnectInput,
) => Promise<PrototypeConnectResult | null> {
  const command = useWorkspaceCommand();
  return (input) =>
    command((context) => connectPrototype(input, context)).then(
      (result) => {
        if (result.ok) return result.data!;
        notify(result.error?.message ?? 'Not connected.', {
          severity: 'error',
        });
        return null;
      },
      (error: unknown) => {
        notify(
          `Not connected: ${error instanceof Error ? error.message : String(error)}`,
          {
            severity: 'error',
          },
        );
        return null;
      },
    );
}
