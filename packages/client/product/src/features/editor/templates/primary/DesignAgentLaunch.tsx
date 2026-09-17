import { useEffect, useRef } from 'react';
import { useDesignRunWorkspacePanel } from '@/features/design-agent/DesignRunWorkspaceProvider';
import { useWorkSpace } from './WorkSpaceContext';

/** Reveal the existing document panel for the dashboard's owned launch. */
export function DesignAgentLaunch() {
  const panel = useDesignRunWorkspacePanel();
  const workspace = useWorkSpace();
  const revealed = useRef(false);
  useEffect(() => {
    if (!panel?.launchRequested || revealed.current) return;
    revealed.current = true;
    workspace.showDesignAgent();
  }, [panel?.launchRequested, workspace]);
  return null;
}
