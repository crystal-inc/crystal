import { useEffect, useRef, useState } from 'react';
import {
  createWorkspace,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { useDesignRunLaunchQueue } from '@/features/design-agent/DesignRunWorkspaceProvider';

export function useAgentWorkspaceLaunch() {
  const { catalog } = useWorkspaceCatalog();
  const { navigate } = useNavigation();
  const launches = useDesignRunLaunchQueue();
  const active = useRef(false),
    inFlight = useRef(false);
  const [pending, setPending] = useState(false),
    [error, setError] = useState<string | null>(null);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  return {
    pending,
    error,
    available: launches !== null && launches.isActive(),
    async submit(prompt: string) {
      if (
        !prompt.trim() ||
        inFlight.current ||
        !active.current ||
        !launches?.isActive()
      )
        return;
      inFlight.current = true;
      setPending(true);
      setError(null);
      try {
        const workspace = await createWorkspace({ catalog });
        if (!active.current || !launches.isActive()) return;
        const scope = { workspaceId: workspace.id, documentId: workspace.id };
        if (!launches.enqueue(scope, prompt))
          throw new Error('Unable to open the design request.');
        navigate({ screen: 'editor', workspaceId: workspace.id });
      } catch {
        if (active.current && launches.isActive())
          setError(
            "Couldn't create workspace. Your prompt is kept; try again.",
          );
      } finally {
        inFlight.current = false;
        if (active.current) setPending(false);
      }
    },
  };
}
