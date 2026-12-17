import { useState } from 'react';
import { sha256 } from '@repo/shared';
import { Button } from '@repo/ui-kit/buttons/Button';
import { getClientHost } from '@/platform';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { readProjectSources } from '../application/projectSources';
import {
  assertProjectFolderName,
  grantedBrowserFolder,
  rememberBrowserFolder,
  type BrowserProjectFolder,
} from '../application/browserProjectFolder';
import type { LayerLocation } from '../application/sourceLocations';
import { ProjectFolderButton } from './ProjectFolderButton';

export function LayerSourceLocation({ location }: { location: LayerLocation }) {
  const doc = useWorkspaceDoc();
  const [excerpt, setExcerpt] = useState('');
  const [status, setStatus] = useState('');
  const [pending, setPending] = useState(false);
  const folder = grantedBrowserFolder(doc, location.projectId);
  const localAi = getClientHost().localAi;
  const show = async (selected?: BrowserProjectFolder) => {
    setPending(true);
    setStatus('');
    setExcerpt('');
    try {
      if (selected && location.origin === 'folder')
        assertProjectFolderName(selected, location.name);
      const source = selected
        ? await selected.readFile(location.file)
        : (
            await readProjectSources(
              { workspaceId: doc.id, projectId: location.projectId },
              localAi?.codeProject?.bind(localAi),
            )
          ).sources.get(location.file);
      if (source === undefined)
        throw new Error(
          'This file was not found in the selected project sources.',
        );
      if (sha256(source) !== location.fileHash)
        throw new Error(
          'This file has changed since import. The saved location refers to the imported version.',
        );
      if (selected) rememberBrowserFolder(doc, location.projectId, selected);
      const first = Math.max(0, location.line - 3);
      const lines = source.split(/\r\n|\n|\r/).slice(first, location.line + 2);
      setExcerpt(
        lines
          .map(
            (line, index) =>
              `${first + index + 1}  ${line.length > 800 ? line.slice(0, 800) + '…' : line}`,
          )
          .join('\n'),
      );
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(false);
    }
  };
  return (
    <div className='flex min-w-0 flex-col items-start gap-1'>
      <span className='max-w-full select-text break-all font-mono text-[11px]'>
        {location.file}:{location.line}
      </span>
      {(location.origin === 'folder' && !folder) ||
      (location.origin === 'attached' && !localAi?.codeProject) ? (
        <ProjectFolderButton
          label='Choose folder to view source'
          disabled={pending}
          onSelect={show}
        />
      ) : (
        <Button
          variant='ghost'
          disabled={pending}
          onClick={() => void show(folder)}
        >
          {pending ? 'Reading…' : 'View source'}
        </Button>
      )}
      {status ? (
        <p role='status' className='text-label text-foreground-secondary'>
          {status}
        </p>
      ) : null}
      {excerpt ? (
        <pre
          aria-label='Source excerpt'
          className='max-w-full select-text overflow-auto text-[11px]'
        >
          {excerpt}
        </pre>
      ) : null}
    </div>
  );
}
