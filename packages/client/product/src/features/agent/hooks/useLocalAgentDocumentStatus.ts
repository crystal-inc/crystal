import { useCallback, useSyncExternalStore } from 'react';
import {
  localAgentDocuments,
  type LocalAgentDocumentStatus,
} from '../local/localAgentDocuments';

/**
 * Where this document stands with the on-device agent, for as long as the caller shows the
 * AI panel for it — which is also what mirrors it into the helper (`hold`): a document is
 * mirrored only while the AI is shown or used for it. `unavailable` for any document the
 * on-device agent does not serve (hosted, or no helper on this host).
 */
export function useLocalAgentDocumentStatus(
  documentId: string,
): LocalAgentDocumentStatus {
  const subscribe = useCallback(
    (listener: () => void) => {
      const release = localAgentDocuments.hold(documentId);
      const unsubscribe = localAgentDocuments.subscribe(documentId, listener);
      return () => {
        unsubscribe();
        release();
      };
    },
    [documentId],
  );
  return useSyncExternalStore(subscribe, () =>
    localAgentDocuments.status(documentId),
  );
}
