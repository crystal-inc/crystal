import { useSyncExternalStore } from 'react';
import {
  getCurrentDesignRunPanel,
  subscribeCurrentDesignRunPanel,
} from '@/features/design-agent/ui/currentDesignRunPanel';
import { DesignRunPanel } from '@/features/design-agent/ui/DesignRunPanel';
import { DesignRunDiagnostics } from './DesignRunDiagnostics';
import { workspaceHeadRegistry } from '@/features/editor/core/workspace/workspaceHeadRegistry';

/**
 * The COMPLETE design-run surface — start options, evidence, steering,
 * candidates, review facts, conflicts, rollback — as a development tool.
 *
 * The product keeps the AI panel a conversation and puts the decision on the
 * canvas; everything the run can be asked or told beyond that lives here, in
 * the devtools shell, where it never ships.
 */
export function DesignRunTab() {
  const panel = useSyncExternalStore(
    subscribeCurrentDesignRunPanel,
    getCurrentDesignRunPanel,
    getCurrentDesignRunPanel,
  );
  if (panel === null) {
    return (
      <p role='status' className='p-3 text-label text-foreground-muted'>
        Open a document with a connected design agent to inspect its run.
      </p>
    );
  }
  return (
    <div className='h-full min-h-0 overflow-hidden'>
      <DesignRunDiagnostics
        session={panel.session}
        startReadiness={panel.startReadiness}
        documentHead={workspaceHeadRegistry
          .storeFor(panel.session.getState().scope.documentId)
          .getSnapshot()}
      />
      <DesignRunPanel {...panel} />
    </div>
  );
}
