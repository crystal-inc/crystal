import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { useAuthServices } from '@/features/auth/core/authServices';
import { createGithubRepositoryPicker } from '@/features/github/core/githubRepositoryPicker';
import { createGithubRepositoryQueries } from '@/features/github/queries/githubRepositoryQueries';
import { getClientHost } from '@/platform';
import { invalidateCodeProjectOptions } from '../queries/codeProjectQueries';
import { useCodeProjectOwnerId } from './useCodeProjectOwnerId';
import {
  assertWorkspaceCanEdit,
  getWorkspaceEditAuthority,
} from '../workspace/workspaceEditAuthority';

/** A mounted source chooser owns its requests and the exact account and document. */
export function useWorkspaceGithubPicker({
  document,
  isActive,
  subscribeActivity,
  onImported,
}: {
  document: WorkspaceDoc;
  isActive(): boolean;
  subscribeActivity(listener: () => void): () => void;
  onImported?(): void;
}) {
  const queryClient = useQueryClient();
  const projectOwnerId = useCodeProjectOwnerId();
  const { session: authentication } = useAuthServices();
  const [{ picker, isCurrent }] = useState(() => {
    const host = getClientHost();
    const repositories = host.localAi!.repositories!;
    const snapshot = authentication.getSnapshot();
    const principal =
      snapshot.status === 'authenticated' ? snapshot.principal : null;
    const isCurrent = () => {
      const latest = authentication.getSnapshot();
      return (
        principal !== null &&
        latest.status === 'authenticated' &&
        latest.principal.userId === principal.userId &&
        latest.principal.sessionId === principal.sessionId &&
        isActive()
      );
    };
    const picker = createGithubRepositoryPicker({
      host: repositories,
      reads: createGithubRepositoryQueries(queryClient, repositories, [
        principal?.userId,
        principal?.sessionId,
      ]),
      workspaceId: document.id,
      isCurrent,
      assertCanEdit: () => assertWorkspaceCanEdit(document),
      openExternal: async (url) => {
        if (!host.browser) throw new Error('External browser unavailable');
        await host.browser.openExternal(url);
      },
      copyText: (text) => navigator.clipboard.writeText(text),
      openProject: async () => {
        if (projectOwnerId)
          await invalidateCodeProjectOptions(queryClient, projectOwnerId);
        if (isCurrent()) onImported?.();
      },
    });
    return { picker, isCurrent };
  });
  const generation = useRef(0);
  useMountEffect(() => {
    const current = ++generation.current;
    const retire = () => {
      if (!isCurrent()) picker.cancel();
    };
    const stopActivity = subscribeActivity(retire);
    const stopAuth = authentication.subscribe(retire);
    const stopDocument = document.subscribeDestroyed(() => picker.cancel());
    const authority = getWorkspaceEditAuthority(document);
    const stopAuthority = authority?.subscribe(() => {
      if (authority.getSnapshot().status !== 'edit') picker.cancel();
    });
    void picker.load();
    return () => {
      picker.cancel();
      stopActivity();
      stopAuth();
      stopDocument();
      stopAuthority?.();
      // React development replay remounts the same owner before this microtask.
      queueMicrotask(() => {
        if (generation.current === current) picker.dispose();
      });
    };
  });
  return picker;
}
