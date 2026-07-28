import { useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { FileUp } from '@repo/ui-kit/icons';
import type { WorkspaceLocation } from '@repo/workspace';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { ImportWarningsSummary } from '@/shared/components/ImportWarningsSummary';
import { importFigFile, type FigmaImportResult } from './importFigFile';

interface ImportFigButtonProps {
  onImported: (workspaceId: string) => void;
  location?: WorkspaceLocation;
  children?: ReactNode;
}

export function ImportFigButton({
  onImported,
  location,
  children = 'Import .fig',
}: ImportFigButtonProps) {
  const { catalog, mutationOptions } = useWorkspaceCatalog();
  const [pending, setPending] = useState<FigmaImportResult | null>(null);
  const pendingRef = useRef<FigmaImportResult | null>(null);
  const mountedRef = useRef(true);
  const importGenerationRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const importMutation = useMutation({
    ...mutationOptions,
    mutationFn: (file: File) => importFigFile(file, { catalog, location }),
  });

  useMountEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      importGenerationRef.current += 1;
      const abandoned = pendingRef.current;
      pendingRef.current = null;
      abandoned?.dispose();
    };
  });

  const discardPendingImport = () => {
    const abandoned = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    abandoned?.dispose();
  };

  const openPendingImport = () => {
    const selected = pendingRef.current;
    if (!selected) return;
    pendingRef.current = null;
    setPending(null);
    onImported(selected.workspaceId);
  };

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const importGeneration = ++importGenerationRef.current;
    discardPendingImport();
    importMutation.reset();

    try {
      const result = await importMutation.mutateAsync(file);
      if (
        !mountedRef.current ||
        importGeneration !== importGenerationRef.current
      ) {
        result.dispose();
        return;
      }
      if (result.warnings.length > 0) {
        pendingRef.current = result;
        setPending(result);
      } else {
        onImported(result.workspaceId);
      }
    } catch (error) {
      if (
        mountedRef.current &&
        importGeneration === importGenerationRef.current
      ) {
        console.error('.fig import error:', error);
      }
    } finally {
      if (
        mountedRef.current &&
        importGeneration === importGenerationRef.current &&
        fileInputRef.current
      ) {
        fileInputRef.current.value = '';
      }
    }
  };

  return (
    <>
      <Button
        icon={<FileUp aria-hidden='true' size={15} />}
        onClick={() => fileInputRef.current?.click()}
        disabled={importMutation.isPending}
      >
        {importMutation.isPending ? 'Importing…' : children}
      </Button>
      <input
        ref={fileInputRef}
        type='file'
        accept='.fig'
        onChange={(event) => void handleImport(event)}
        className='hidden'
      />

      {importMutation.isError ? (
        <p role='alert' className='text-section-label text-foreground-muted'>
          {importMutation.error instanceof Error
            ? importMutation.error.message
            : 'Import failed'}
        </p>
      ) : null}

      {pending ? (
        <div className='flex flex-col gap-2'>
          <ImportWarningsSummary
            warnings={pending.warnings.map((warning) => warning.reason)}
          />
          <div className='flex items-center justify-end gap-2'>
            <Button variant='ghost' onClick={discardPendingImport}>
              Dismiss
            </Button>
            <Button variant='primary' onClick={openPendingImport}>
              Open workspace
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}
