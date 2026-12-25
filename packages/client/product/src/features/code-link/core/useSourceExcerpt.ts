import { useState } from 'react';
import { getClientHost } from '@/platform';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  grantedBrowserFolder,
  type BrowserProjectFolder,
} from '../application/browserProjectFolder';
import { readSourceExcerpt } from '../application/sourceExcerpt';
import type { LayerLocation } from '../application/sourceLocations';

/** The source behind one layer location, read when the person asks for it. */
export function useSourceExcerpt(location: LayerLocation): {
  readonly excerpt: string;
  readonly error: string;
  readonly pending: boolean;
  /** The sources are not readable here until the person chooses the project's folder. */
  readonly needsFolder: boolean;
  show(selected?: BrowserProjectFolder): Promise<void>;
} {
  const doc = useWorkspaceDoc();
  const [excerpt, setExcerpt] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [granted, setGranted] = useState(() =>
    grantedBrowserFolder(doc, location.projectId),
  );
  const { localAi } = getClientHost();
  return {
    excerpt,
    error,
    pending,
    needsFolder:
      location.origin === 'folder' ? !granted : !localAi?.codeProject,
    async show(selected = granted) {
      setPending(true);
      setError('');
      setExcerpt('');
      try {
        setExcerpt(
          await readSourceExcerpt({
            doc,
            location,
            folder: selected,
            execute: localAi?.codeProject?.bind(localAi),
          }),
        );
        setGranted(selected);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : String(failure));
      } finally {
        setPending(false);
      }
    },
  };
}
