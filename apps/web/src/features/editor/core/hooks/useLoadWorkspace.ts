import { useState, useEffect } from 'react';
import { useWorkspaceStore } from '../stores/workspace';

type LoadState = 'loading' | 'ready' | 'error';

export function useLoadWorkspace(workspaceId: string): LoadState {
  const [state, setState] = useState<LoadState>('loading');
  const loadWorkspace = useWorkspaceStore((s) => s.loadWorkspace);

  useEffect(() => {
    setState('loading');
    loadWorkspace(workspaceId).then((ok) => setState(ok ? 'ready' : 'error'));
  }, [workspaceId, loadWorkspace]);

  return state;
}
