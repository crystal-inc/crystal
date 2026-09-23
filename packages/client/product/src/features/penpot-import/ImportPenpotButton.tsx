import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { FileUp } from '@repo/ui-kit/icons';
import type { WorkspaceLocation } from '@repo/workspace';
import { ImportWarningsSummary } from '@/shared/components/ImportWarningsSummary';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';
import type { PenpotImportResult } from './importPenpotFile';
import { useImportPenpotFileMutation } from './mutations/useImportPenpotFileMutation';

interface ImportPenpotButtonProps {
  readonly onImported: (workspaceId: string) => void;
  readonly location: WorkspaceLocation;
}

export function ImportPenpotButton({
  onImported,
  location,
}: ImportPenpotButtonProps) {
  const [pending, setPending] = useState<PenpotImportResult | null>(null);
  const pendingRef = useRef<PenpotImportResult | null>(null);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  const mutation = useImportPenpotFileMutation(location);

  useMountEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
      pendingRef.current?.dispose();
      pendingRef.current = null;
    };
  });

  const discard = () => {
    pendingRef.current?.dispose();
    pendingRef.current = null;
    setPending(null);
  };

  const open = () => {
    const result = pendingRef.current;
    if (!result) return;
    pendingRef.current = null;
    setPending(null);
    onImported(result.workspaceId);
  };

  const handleImport = async () => {
    let generation: number | null = null;
    try {
      const files = await pickFilesWithFeedback({
        selection: 'single',
        filters: [{ label: 'Penpot', extensions: ['penpot'] }],
      });
      if (!files) return;
      const file = await files[0].toFile();
      generation = ++generationRef.current;
      discard();
      mutation.reset();
      const result = await mutation.mutateAsync(file);
      if (!mountedRef.current || generation !== generationRef.current) {
        result.dispose();
      } else if (result.warnings.length > 0) {
        pendingRef.current = result;
        setPending(result);
      } else {
        onImported(result.workspaceId);
      }
    } catch (error) {
      if (
        mountedRef.current &&
        (generation === null || generation === generationRef.current)
      ) {
        console.error('.penpot import error:', error);
      }
    }
  };

  return (
    <>
      <Button
        icon={<FileUp aria-hidden='true' size={15} />}
        onClick={() => void handleImport()}
        disabled={mutation.isPending}
      >
        {mutation.isPending ? 'Importing…' : 'Import .penpot'}
      </Button>
      {mutation.isError ? (
        <p role='alert' className='text-section-label text-foreground-muted'>
          {mutation.error instanceof Error
            ? mutation.error.message
            : 'Import failed'}
        </p>
      ) : null}
      {pending ? (
        <div className='flex flex-col gap-2'>
          <ImportWarningsSummary
            warnings={pending.warnings.map((entry) => entry.reason)}
          />
          <div className='flex items-center justify-end gap-2'>
            <Button variant='ghost' onClick={discard}>
              Dismiss
            </Button>
            <Button variant='primary' onClick={open}>
              Open workspace
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}
