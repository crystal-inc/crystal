import type { DesignRunDocumentScopeV2 } from './designRunSession';

export interface DesignRunLaunchV2 {
  readonly prompt: string;
  transferred: boolean;
}
/** UI handoffs live only within the authenticated application and belong to an exact document. */
export function createDesignRunLaunchQueue(
  isActive: () => boolean = () => true,
) {
  const pending = new Map<string, DesignRunLaunchV2>();
  const key = (scope: DesignRunDocumentScopeV2) =>
    JSON.stringify([scope.workspaceId, scope.documentId]);
  return {
    isActive,
    enqueue(scope: DesignRunDocumentScopeV2, prompt: string): boolean {
      if (!isActive() || !prompt.trim() || pending.has(key(scope)))
        return false;
      pending.set(key(scope), { prompt, transferred: false });
      return true;
    },
    peek(scope: DesignRunDocumentScopeV2): DesignRunLaunchV2 | undefined {
      return isActive() ? pending.get(key(scope)) : undefined;
    },
    consume(scope: DesignRunDocumentScopeV2): boolean {
      return isActive() && pending.delete(key(scope));
    },
  };
}
export type DesignRunLaunchQueueV2 = ReturnType<
  typeof createDesignRunLaunchQueue
>;
