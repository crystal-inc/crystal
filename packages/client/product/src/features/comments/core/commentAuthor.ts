import { useMemo, useSyncExternalStore } from 'react';
import type { CommentAuthor } from '@repo/workspace';
import { useOptionalAuthServices } from '@/features/auth/core/authServices';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  getWorkspaceEditAuthority,
  isWorkspaceEditable,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import { useProfileData } from '@/features/profile/queries/useProfile';

/**
 * Who comments from this editor, when the editor runs without an account at
 * all (bench screens, tests): this device's user.
 */
export const DEVICE_COMMENT_AUTHOR: CommentAuthor = Object.freeze({
  kind: 'person',
  accountId: 'device',
  name: 'You',
});

const NO_SESSION = () => () => {};

type Session = NonNullable<
  ReturnType<typeof useOptionalAuthServices>
>['session'];
type Snapshot = ReturnType<Session['getSnapshot']>;
type Principal = Extract<Snapshot, { status: 'authenticated' }>['principal'];

/**
 * The last signed-in person per session. They stay the author while the
 * session is merely unreachable or refreshing (`failed`, `bootstrapping`): a
 * local file stays editable then, and so do its comments. Only signing out
 * forgets them.
 */
const lastPrincipals = new WeakMap<Session, Principal>();
function rememberedPrincipal(
  session: Session,
  snapshot: Snapshot | null,
): Principal | null {
  if (snapshot?.status === 'authenticated') {
    lastPrincipals.set(session, snapshot.principal);
    return snapshot.principal;
  }
  if (snapshot === null || snapshot.status === 'unauthenticated') {
    lastPrincipals.delete(session);
    return null;
  }
  return lastPrincipals.get(session) ?? null;
}
const NO_SNAPSHOT = () => null;

/**
 * The signed-in person as a comment author: their account id and the profile
 * display name once loaded, else their email's local part. `null` while the
 * session is not known to be signed in, and for anyone who cannot edit the
 * document — commenting takes the same edit rights as the design.
 */
export function useCommentAuthor(): CommentAuthor | null {
  const services = useOptionalAuthServices();
  const snapshot = useSyncExternalStore(
    services?.session.subscribe ?? NO_SESSION,
    services?.session.getSnapshot ?? NO_SNAPSHOT,
    services?.session.getSnapshot ?? NO_SNAPSHOT,
  );
  const principal = services
    ? rememberedPrincipal(services.session, snapshot)
    : null;
  const { data: profile } = useProfileData({ enabled: principal !== null });
  const displayName = profile?.displayName;
  const editable = useWorkspaceEditable();
  return useMemo(() => {
    if (!editable) return null;
    if (!services) return DEVICE_COMMENT_AUTHOR;
    if (!principal) return null;
    const name =
      displayName?.trim() || principal.email.split('@')[0] || principal.email;
    return { kind: 'person', accountId: principal.userId, name };
  }, [editable, services, principal, displayName]);
}

function useWorkspaceEditable(): boolean {
  const doc = useWorkspaceDoc();
  return useSyncExternalStore(
    (listener) =>
      getWorkspaceEditAuthority(doc)?.subscribe(listener) ?? (() => {}),
    () => isWorkspaceEditable(doc),
    () => isWorkspaceEditable(doc),
  );
}
