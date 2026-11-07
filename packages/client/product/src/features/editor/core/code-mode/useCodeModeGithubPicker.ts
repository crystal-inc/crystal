import { useWorkspaceGithubPicker } from '../code-projects/useWorkspaceGithubPicker';
import { useCanvasSession } from '../workspace/CanvasSessionContext';
import { useCodeModeOwner } from './CodeModeContext';

export function useCodeModeGithubPicker() {
  const canvas = useCanvasSession();
  const owner = useCodeModeOwner()!;
  return useWorkspaceGithubPicker({
    document: canvas.document,
    isActive: () => canvas.binding.isCurrent() && owner.getMode() === 'code',
    subscribeActivity: owner.subscribe,
  });
}
