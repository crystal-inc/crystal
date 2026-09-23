import type { DesignRunWorkspacePanelV2 } from '../composition/DesignRunWorkspaceProvider';

/**
 * The design-run panel of the document the editor currently has open, for
 * surfaces that live OUTSIDE the editor tree — the development-only devtools
 * shell is one. Product surfaces inside the editor read the panel from context;
 * this is the same value published once per bound document.
 */
let current: DesignRunWorkspacePanelV2 | null = null;
const listeners = new Set<() => void>();

export function getCurrentDesignRunPanel(): DesignRunWorkspacePanelV2 | null {
  return current;
}

export function publishCurrentDesignRunPanel(
  panel: DesignRunWorkspacePanelV2 | null,
): void {
  if (current === panel) return;
  current = panel;
  for (const listener of [...listeners]) listener();
}

export function subscribeCurrentDesignRunPanel(
  listener: () => void,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
