// TODO(hosted): the editor's sync status (delayed / offline / stopped / access
// removed, with Retry) was removed from the top bar. Bring it back with the
// hosted work, through the shared toast surface rather than the top bar. The
// logic is kept below, commented out, until then.
//
// import { useSyncExternalStore } from 'react';
// import {
//   useOptionalWorkspaceConnection,
//   useOptionalWorkspaceHeadStore,
// } from '@/features/editor/core/workspace/WorkspaceDocContext';
// import type {
//   WorkspaceHeadSnapshotV1,
//   WorkspaceSyncFailureV1,
// } from '@/features/editor/core/workspace/workspaceHead';
//
// /** A non-healthy sync state worth showing; `null` when there is nothing to say. */
// export type WorkspaceSyncStatus =
//   | Readonly<{ kind: 'delayed' | 'revoked' }>
//   | Readonly<{ kind: 'offline'; retry: (() => void) | null }>
//   | Readonly<{
//       kind: 'failed';
//       reason: WorkspaceSyncFailureV1 | null;
//       retry: (() => void) | null;
//     }>;
//
// const subscribeNothing = () => () => undefined;
// const noHead = () => null;
//
// function syncStatusOf(
//   head: WorkspaceHeadSnapshotV1,
//   retry: (() => void) | null,
// ): WorkspaceSyncStatus | null {
//   const connectivity = head.connectivity;
//   switch (connectivity) {
//     case 'connecting':
//     case 'reconnecting':
//     case 'online':
//       return null;
//     case 'degraded':
//       return { kind: 'delayed' };
//     case 'revoked':
//       return { kind: connectivity };
//     case 'offline':
//       return { kind: 'offline', retry };
//     case 'failed':
//       return {
//         kind: 'failed',
//         reason: head.syncFailure === 'session-ended' ? null : head.syncFailure,
//         retry,
//       };
//     default: {
//       const unreachable: never = connectivity;
//       return unreachable;
//     }
//   }
// }
//
// /** The open document's sync health; `null` without a realtime document. */
// export function useWorkspaceSyncStatus(): WorkspaceSyncStatus | null {
//   const store = useOptionalWorkspaceHeadStore();
//   const connection = useOptionalWorkspaceConnection();
//   const head = useSyncExternalStore(
//     store?.subscribe ?? subscribeNothing,
//     store?.getSnapshot ?? noHead,
//     store?.getSnapshot ?? noHead,
//   );
//   return head === null ? null : syncStatusOf(head, connection?.retry ?? null);
// }
//
// // --- What the top bar showed for each status (was TopBarSyncStatus.tsx) ---
//
// const KEPT_LOCALLY = 'Your edits are kept on this device until sync resumes.';
// const INTEGRITY_STOP =
//   "This document can't sync right now because its saved data failed a safety check. Your local changes are kept.";
// const UPDATE_REJECTED =
//   "The server rejected your recent changes, so this file isn't syncing. They're kept on this device.";
// const PROTOCOL_RETIRED =
//   'This version of Crystal can no longer sync. Reload or update the app to keep syncing. Your local changes are kept.';
//
// function detailOf(status: WorkspaceSyncStatus): string {
//   if (status.kind !== 'failed') return KEPT_LOCALLY;
//   switch (status.reason) {
//     case 'document-integrity':
//       return INTEGRITY_STOP;
//     case 'protocol-retired':
//       return PROTOCOL_RETIRED;
//     case 'update-rejected':
//       return UPDATE_REJECTED;
//     case null:
//       return KEPT_LOCALLY;
//   }
// }
//
// function failedLabelOf(
//   reason: Extract<WorkspaceSyncStatus, { kind: 'failed' }>['reason'],
// ): string {
//   switch (reason) {
//     case 'document-integrity':
//       return 'Sync blocked';
//     case 'protocol-retired':
//       return 'Update required';
//     case 'update-rejected':
//       return 'Changes not saved';
//     case null:
//       return 'Sync stopped';
//   }
// }
//
// function labelOf(status: WorkspaceSyncStatus): string {
//   switch (status.kind) {
//     case 'delayed':
//       return 'Sync delayed';
//     case 'offline':
//       return 'Offline';
//     case 'failed':
//       return failedLabelOf(status.reason);
//     case 'revoked':
//       return 'Access removed';
//   }
// }
//
// /**
//  * Top-bar sync health. The live region is always mounted and filled only
//  * for sync problems worth surfacing, so each change is announced.
//  * Offline and stopped states offer a retry, except a retired protocol, which
//  * needs an app update; every other state recovers itself.
//  */
// export function TopBarSyncStatus() {
//   const status = useWorkspaceSyncStatus();
//   const detail = status ? detailOf(status) : KEPT_LOCALLY;
//   // A retired protocol fails the same way on every retry; only an update helps.
//   const retry =
//     status?.kind === 'offline' ||
//     (status?.kind === 'failed' && status.reason !== 'protocol-retired')
//       ? status.retry
//       : null;
//   return (
//     <div className='pointer-events-auto flex h-full shrink-0 items-center gap-1'>
//       <Tooltip text={status ? detail : ''}>
//         <p
//           role='status'
//           className='whitespace-nowrap text-label font-medium text-foreground-muted'
//         >
//           {status ? (
//             <>
//               {labelOf(status)}
//               <span className='sr-only'>. {detail}</span>
//             </>
//           ) : null}
//         </p>
//       </Tooltip>
//       {retry ? (
//         <button
//           type='button'
//           aria-label='Retry sync'
//           onClick={retry}
//           className={TOP_BAR_TEXT_BUTTON_CLASS_NAME}
//         >
//           Retry
//         </button>
//       ) : null}
//     </div>
//   );
// }
export {};
