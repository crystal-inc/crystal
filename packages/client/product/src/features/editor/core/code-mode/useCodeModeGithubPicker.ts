import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createGithubRepositoryQueries } from '@/features/github/queries/githubRepositoryQueries';
import { useMountEffect } from '@repo/shared/react';
import { getClientHost } from '@/platform';
import { useAuthServices } from '@/features/auth/core/authServices';
import { createGithubRepositoryPicker } from '@/features/github/core/githubRepositoryPicker';
import { useCanvasSession } from '../workspace/CanvasSessionContext';
import {
  assertWorkspaceCanEdit,
  getWorkspaceEditAuthority,
} from '../workspace/workspaceEditAuthority';
import { useCodeModeOwner, useCodeModeProject } from './CodeModeContext';

/** A source import is owned by the exact signed-in user, document and Code presentation. */
export function useCodeModeGithubPicker() {
  const queryClient = useQueryClient();
  const { session: authentication } = useAuthServices();
  const canvas = useCanvasSession();
  const owner = useCodeModeOwner()!;
  const project = useCodeModeProject()!;
  const [principal] = useState(() => {
    const initial = authentication.getSnapshot();
    return initial.status === 'authenticated' ? initial.principal : null;
  });
  const [picker] = useState(() => {
    const host = getClientHost();
    const isCurrent = () => {
      const latest = authentication.getSnapshot();
      return (
        principal !== null &&
        latest.status === 'authenticated' &&
        latest.principal.userId === principal.userId &&
        latest.principal.sessionId === principal.sessionId &&
        canvas.binding.isCurrent() &&
        owner.getMode() === 'code'
      );
    };
    return createGithubRepositoryPicker({
      host: host.localAi!.repositories!,
      reads: createGithubRepositoryQueries(
        queryClient,
        host.localAi!.repositories!,
        [principal?.userId, principal?.sessionId],
      ),
      workspaceId: canvas.document.id,
      isCurrent,
      assertCanEdit: () => assertWorkspaceCanEdit(canvas.document),
      openExternal: async (url) => {
        if (!host.browser) throw new Error('External browser unavailable');
        await host.browser.openExternal(url);
      },
      copyText: (text) => navigator.clipboard.writeText(text),
      openProject: async (imported) => {
        if (!isCurrent()) return;
        assertWorkspaceCanEdit(canvas.document);
        await project.openExisting({
          id: imported.id,
          name: imported.name,
          workspaceId: canvas.document.id,
        });
      },
    });
  });
  const generation = useRef(0);
  useMountEffect(() => {
    const current = ++generation.current;
    const retire = () => {
      const snapshot = authentication.getSnapshot();
      if (
        owner.getMode() !== 'code' ||
        !canvas.binding.isCurrent() ||
        snapshot.status !== 'authenticated'
      )
        picker.cancel();
    };
    const stopOwner = owner.subscribe(retire);
    const stopAuth = authentication.subscribe(() => {
      const latest = authentication.getSnapshot();
      if (
        !principal ||
        latest.status !== 'authenticated' ||
        latest.principal.userId !== principal.userId ||
        latest.principal.sessionId !== principal.sessionId
      )
        picker.cancel();
    });
    const stopDocument = canvas.document.subscribeDestroyed(() =>
      picker.cancel(),
    );
    const authority = getWorkspaceEditAuthority(canvas.document);
    const stopAuthority = authority?.subscribe(() => {
      if (authority.getSnapshot().status !== 'edit') picker.cancel();
    });
    void picker.load();
    return () => {
      picker.cancel();
      stopOwner();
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
