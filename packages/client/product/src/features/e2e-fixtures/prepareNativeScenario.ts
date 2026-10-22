import type { WorkspaceDoc } from '@repo/workspace';
import type { WorkspaceStorageNamespace } from '@repo/workspace/persistence';
import { createImportedWorkspace } from '@repo/workspace/operations';
/** E2E data setup must enter through the real native publication protocol. */
export function prepareNativeScenario(input: {
  namespace: WorkspaceStorageNamespace;
  workspaceId: string;
  workspaceName: string;
  register: () => Promise<void>;
  isRegistered?: () => Promise<boolean>;
  populate: (doc: WorkspaceDoc) => Promise<void>;
}) {
  return createImportedWorkspace(
    {
      namespace: input.namespace,
      workspaceId: input.workspaceId,
      workspaceName: input.workspaceName,
      attemptId: 'e2e-native-scenario-v1',
      register: input.register,
      isRegistered: input.isRegistered,
    },
    input.populate,
  );
}
