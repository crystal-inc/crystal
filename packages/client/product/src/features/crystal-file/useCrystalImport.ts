import type { ResourceOrigin } from '@/features/workspace-catalog/resourceLinkContext';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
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
  origin?: ResourceOrigin,
): CrystalImporter {
  const { hosted } = useWorkspaceCatalog();
  const { captureNavigation } = useNavigation();
  const pendingOpen = useRef<(() => void) | null>(null);
  const [pending, setPending] = useState<CrystalImportResult | null>(null);
  const pendingRef = useRef<CrystalImportResult | null>(null);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  const mutation = useImportCrystalFileMutation(location, origin);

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
    pendingOpen.current?.();
    pendingOpen.current = null;
  };

  const importFile = async (
    file: File,
    preparedNavigate = hosted?.version === 2 ? captureNavigation() : null,
    captured = mutation.capture(),
  ) => {
    const generation = ++generationRef.current;
    try {
      discard();
      mutation.reset();
      const result = await mutation.mutateAsync({ file, options: captured });
      const openResult = () => {
        if (hosted?.version === 2) {
          hosted.scope.assertActive();
          preparedNavigate?.({
            screen: 'editor',
            workspaceId: result.workspaceId,
            ...(captured.hosted?.origin?.linkId
              ? { linkId: captured.hosted.origin.linkId }
              : {}),
          });
        } else onImported(result.workspaceId);
      };
      if (
        !mountedRef.current ||
        generation !== generationRef.current ||
        hosted?.scope.signal.aborted
      ) {
        result.dispose();
      } else if (result.warnings.length > 0) {
        pendingOpen.current = openResult;
        pendingRef.current = result;
        setPending(result);
      } else {
        openResult();
      }
    } catch (error) {
      if (
        mountedRef.current &&
        generation === generationRef.current &&
        !hosted?.scope.signal.aborted
      ) {
        console.error('.crystal import error:', error);
        notifyFailure(error, 'Import failed');
      }
    }
  };

  const pick = async () => {
    try {
      const navigate = hosted?.version === 2 ? captureNavigation() : null;
      const captured = mutation.capture();
      const files = await pickFilesWithFeedback({
        selection: 'single',
        filters: [{ label: 'Crystal', extensions: ['crystal'] }],
      });
      if (!files) return;
      if (!mountedRef.current || hosted?.scope.signal.aborted) return;
      const file = await files[0].toFile();
      if (!mountedRef.current || hosted?.scope.signal.aborted) return;
      await importFile(file, navigate, captured);
    } catch (error) {
      if (mountedRef.current && !hosted?.scope.signal.aborted) {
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
