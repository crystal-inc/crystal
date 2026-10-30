import type { PresenceProvider } from '@repo/renderer';
import type { WorkspaceDoc } from '@repo/workspace';
import { LocalPresenceProvider } from './localPresence';
import { getCurrentDoc } from './currentDoc';
import { getWorkspaceCollaboration } from '../workspace/collaboration/documentPresence';

const detachedPresence = new LocalPresenceProvider();
export function getDocumentPresence(doc: WorkspaceDoc, viewId = 'main') {
  return getWorkspaceCollaboration(doc).getView(viewId);
}
export function getCurrentPresence() {
  const doc = getCurrentDoc();
  return doc ? getDocumentPresence(doc) : detachedPresence;
}

/** Non-React operations resolve the current owner at invocation; engines and hooks capture their view. */
export const presenceProvider: PresenceProvider = {
  getLocalPresence: () => getCurrentPresence().getLocalPresence(),
  setLocalPresence: (state, authoredSnapshot) =>
    getCurrentPresence().setLocalPresence(state, authoredSnapshot),
  getRemotePresences: () => getCurrentPresence().getRemotePresences(),
  subscribe: (listener) => getCurrentPresence().subscribe(listener),
  setLocalKey: (key, value) => getCurrentPresence().setLocalKey(key, value),
  setSharedKey: (key, value) => getCurrentPresence().setSharedKey(key, value),
  getKeyedPresences: () => getCurrentPresence().getKeyedPresences(),
  subscribeKeyed: (pattern, listener) =>
    getCurrentPresence().subscribeKeyed(pattern, listener),
};
export function clearLocalPresence(): void {
  getCurrentPresence().clearLocal();
}

export function createLocalPresenceProvider(): PresenceProvider {
  return new LocalPresenceProvider();
}
