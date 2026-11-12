import { Tooltip } from '@repo/ui-kit/overlays';
import { useSyncExternalStore } from 'react';
import { useOptionalWorkspaceDoc } from '../WorkspaceDocContext';
import { getWorkspaceCollaboration } from './documentPresence';
import type { CollaboratorIdentity } from './workspaceCollaboration';

const empty: readonly CollaboratorIdentity[] = [];
const emptySnapshot = () => empty;
const noSubscription = () => () => {};

/** Roster identity snapshot stays stable through high-frequency pointer frames. */
export function Collaborators() {
  const doc = useOptionalWorkspaceDoc();
  const owner = doc ? getWorkspaceCollaboration(doc) : null;
  const peers = useSyncExternalStore(
    owner?.subscribe ?? noSubscription,
    owner?.getRoster ?? emptySnapshot,
    emptySnapshot,
  );
  if (peers.length === 0) return null;
  return (
    <div
      className='flex shrink-0 items-center gap-1 px-2'
      role='group'
      aria-label='Collaborators'
    >
      {peers.slice(0, 5).map((peer) => (
        <Tooltip key={peer.connectionId} text={peer.name}>
          <span
            aria-label={peer.name}
            className='flex size-6 items-center justify-center rounded-full text-[10px] font-medium text-white'
            style={{ backgroundColor: peer.color }}
          >
            {peer.name
              .trim()
              .split(/\s+/)
              .slice(0, 2)
              .map((part) => part[0])
              .join('')
              .toUpperCase() || '?'}
          </span>
        </Tooltip>
      ))}
      {peers.length > 5 && (
        <span
          className='text-muted-foreground text-xs'
          aria-label={`${peers.length - 5} more collaborators`}
        >
          +{peers.length - 5}
        </span>
      )}
    </div>
  );
}
