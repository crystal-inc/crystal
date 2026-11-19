import { memo, useMemo, useSyncExternalStore } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { notify } from '@repo/ui-kit/feedback/notify';
import { Tooltip } from '@repo/ui-kit/overlays';
import {
  isReadyForDev,
  readyForDevCandidates,
  toggleReadyForDev,
} from '@/features/editor/core/code-mode/readyForDev';
import { useCodeCanvasWork } from '@/features/editor/core/code-mode/useCodeCanvasWork';
import {
  useCanvasPageStore,
  useCanvasSceneStore,
} from '@/features/editor/core/hooks/useCanvasState';
import { useCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import {
  getWorkspaceEditAuthority,
  isWorkspaceEditable,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import {
  CanvasLabelControl,
  CanvasLabelStatusSlot,
  CanvasLabelControls,
} from './CanvasLabelControls';

const noSubscription = () => () => {};
const READY_IDLE_PROXIMITY = { horizontal: 40, above: 24, below: 80 };

export function CanvasReadyForDev() {
  const { document } = useCanvasSession();
  const authority = getWorkspaceEditAuthority(document);
  const editable = useSyncExternalStore(
    authority?.subscribe ?? noSubscription,
    () => isWorkspaceEditable(document),
  );
  const ids = useCanvasSceneStore(
    useShallow(({ graph }) => readyForDevCandidates(graph)),
  );
  const pageId = useCanvasPageStore((state) => state.activePageId);
  const work = useCodeCanvasWork(document, pageId);
  const workingStatusIds = useMemo(
    () => ids.filter((id) => work.get(id)?.codeWork),
    [ids, work],
  );
  return (
    <CanvasLabelControls
      statusIds={ids}
      workingStatusIds={workingStatusIds.length ? workingStatusIds : undefined}
      idleProximity={READY_IDLE_PROXIMITY}
      className='pointer-events-none absolute inset-0 z-20'
    >
      {ids.map((nodeId) => (
        <ReadyForDev
          key={nodeId}
          nodeId={nodeId}
          editable={editable}
          codeWork={work.get(nodeId)?.codeWork ?? false}
        />
      ))}
    </CanvasLabelControls>
  );
}

const ReadyForDev = memo(function ReadyForDev({
  nodeId,
  editable,
  codeWork,
}: {
  nodeId: string;
  editable: boolean;
  codeWork: boolean;
}) {
  const { document, binding } = useCanvasSession();
  const store = document.pluginData;
  const name = useCanvasSceneStore(({ graph }) => graph?.getNode(nodeId)?.name);
  const ready = useSyncExternalStore(
    (listener) => store.subscribe(listener),
    () => isReadyForDev(document, nodeId),
  );
  const label = ready ? 'Remove ready for dev' : 'Mark as ready for dev';
  const toggle = () => {
    if (
      !binding.isCurrent() ||
      !isWorkspaceEditable(document) ||
      !binding.state.scene.getState().graph?.getNode(nodeId)
    )
      return;
    try {
      toggleReadyForDev(document, nodeId);
    } catch {
      notify('Could not update Ready for dev.', { severity: 'error' });
    }
  };
  return (
    <CanvasLabelControl
      nodeId={nodeId}
      visual={{
        kind: 'status',
        icon: editable || ready ? 'code' : undefined,
        ready,
        codeWork,
      }}
    >
      <CanvasLabelStatusSlot
        status={
          editable || ready ? (
            <Tooltip label={editable ? label : 'Ready for dev'}>
              <button
                type='button'
                aria-label={name ? `${label} · ${name}` : label}
                aria-pressed={ready}
                disabled={!editable}
                className='size-5 enabled:cursor-pointer'
                onClick={toggle}
              />
            </Tooltip>
          ) : undefined
        }
        working={<span role='status' aria-label='Agent working' />}
      />
    </CanvasLabelControl>
  );
});
