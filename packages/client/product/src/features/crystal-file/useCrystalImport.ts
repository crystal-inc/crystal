import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceLocation } from '@repo/workspace';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';
import { notifyFailure } from '@/shared/notifyFailure';
import type { CrystalImportResult } from './importCrystalFile';
import { useImportCrystalFileMutation } from './mutations/useImportCrystalFileMutation';

/**
 * One `.crystal` import flow shared by every entry point on a page — the
 * picker button and the drop zone — so they run one mutation and hold one
 * warnings summary. A result that arrives after a newer import started, or
 * after the owner unmounted, is disposed instead of opened.
 */
export interface CrystalImporter {
  /** A finished import whose warnings wait for the user's decision. */
  readonly pending: CrystalImportResult | null;
  readonly isImporting: boolean;
  pick(): Promise<void>;
  importFile(file: File): Promise<void>;
  discard(): void;
  open(): void;
}

export function useCrystalImport(
  location: WorkspaceLocation,
  onImported: (workspaceId: string) => void,
): CrystalImporter {
  const [pending, setPending] = useState<CrystalImportResult | null>(null);
  const pendingRef = useRef<CrystalImportResult | null>(null);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  const mutation = useImportCrystalFileMutation(location);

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

  const importFile = async (file: File) => {
    const generation = ++generationRef.current;
    try {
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
      if (mountedRef.current && generation === generationRef.current) {
        console.error('.crystal import error:', error);
        notifyFailure(error, 'Import failed');
      }
    }
  };

  const pick = async () => {
    try {
      const files = await pickFilesWithFeedback({
        selection: 'single',
        filters: [{ label: 'Crystal', extensions: ['crystal'] }],
      });
      if (!files) return;
      await importFile(await files[0].toFile());
    } catch (error) {
      if (mountedRef.current) {
        console.error('.crystal import error:', error);
        notifyFailure(error, 'Import failed');
      }
    }
  };

  return {
    pending,
    isImporting: mutation.isPending,
    pick,
    importFile,
    discard,
    open,
  };
}
