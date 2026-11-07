import { useState } from 'react';
import { getClientHost } from '@/platform';
import { useCanvasSession } from '../workspace/CanvasSessionContext';
import { useCodeModeOwner, useCodeModeProject } from './CodeModeContext';

/** Source choice is explicit; a late OS dialog cannot attach to a retired Code presentation. */
export function useCodeModeProjectStart() {
  const owner = useCodeModeOwner()!;
  const project = useCodeModeProject()!;
  const session = useCanvasSession();
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const host = getClientHost();
  const available = !!host.localAi?.codeProject;
  return {
    available,
    canConnectRepository: available && !!host.localAi?.repositories,
    canPickDirectory: available && !!host.files.pickDirectory,
    picking,
    error,
    openCanvas() {
      if (owner.getMainScreen() !== 'canvas') owner.swapScreens();
    },
    async chooseFolder() {
      if (picking || !available || !host.files.pickDirectory) return;
      setPicking(true);
      setError(null);
      const controller = new AbortController();
      const stop = owner.subscribe(() => {
        if (owner.getMode() !== 'code') controller.abort();
      });
      const current = () =>
        !controller.signal.aborted &&
        session.binding.isCurrent() &&
        owner.getMode() === 'code';
      try {
        const selected = await host.files.pickDirectory();
        if (!current()) return;
        if (selected.status === 'selected')
          await project.connectFolder(selected.directory);
        else if (selected.status === 'failed')
          setError('Folder couldn’t be opened. Try again.');
      } catch {
        if (current()) setError('Folder couldn’t be opened. Try again.');
      } finally {
        stop();
        setPicking(false);
      }
    },
  };
}
