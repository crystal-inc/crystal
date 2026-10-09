import type { ResourceOrigin } from '@/features/workspace-catalog/resourceLinkContext';
import { CommittedWorkspaceError } from '@/features/workspace-catalog/application/registerImportedWorkspace';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceLocation } from '@repo/workspace';
import { pickFiles } from '@/platform';
import { notifyFailure } from '@/shared/notifyFailure';
import type { CrystalImportResult } from './importCrystalFile';
import { useImportCrystalFileMutation } from './mutations/useImportCrystalFileMutation';

export interface CrystalImporter {
  readonly pending: CrystalImportResult | null;
  readonly incomplete?: CommittedWorkspaceError | null;
  readonly isImporting: boolean;
  pick(): Promise<void>;
  importFile(file: File): Promise<void>;
  discard(): void;
  open(): void;
}

/** Latest gesture owns picker, conversion, parsing, registration and completion. */
export function useCrystalImport(
  location: WorkspaceLocation,
  onImported: (workspaceId: string) => void,
  origin?: ResourceOrigin,
): CrystalImporter {
  const { hosted } = useWorkspaceCatalog();
  const { captureNavigation } = useNavigation();
  const pendingOpen = useRef<(() => void) | null>(null);
  const [pending, setPending] = useState<CrystalImportResult | null>(null);
  const [incomplete, setIncomplete] = useState<CommittedWorkspaceError | null>(
    null,
  );
  const incompleteRef = useRef<CommittedWorkspaceError | null>(null);
  const [busy, setBusy] = useState(false);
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
  const clearPending = () => {
    pendingRef.current?.dispose();
    pendingRef.current = null;
    pendingOpen.current = null;
    setPending(null);
  };
  const discard = () => {
    generationRef.current += 1;
    clearPending();
    incompleteRef.current = null;
    setIncomplete(null);
    setBusy(false);
  };
  const current = (generation: number) =>
    mountedRef.current &&
    generation === generationRef.current &&
    !hosted?.scope.signal.aborted;
  const assertCurrent = (generation: number) => {
    if (!current(generation)) throw new Error('Import attempt ended.');
  };
  const failed = (generation: number, error: unknown) => {
    if (!current(generation)) return;
    if (error instanceof CommittedWorkspaceError) {
      incompleteRef.current = error;
      setIncomplete(error);
    } else {
      console.error('.crystal import error:', error);
      notifyFailure(error, 'Import failed');
    }
  };
  const begin = () => {
    // A drop zone or another caller must also honor the explicit another-file choice.
    if (incompleteRef.current) return null;
    const generation = ++generationRef.current;
    clearPending();
    mutation.reset();
    setBusy(true);
    return generation;
  };
  const run = async (
    file: File,
    generation: number,
    captured: ReturnType<typeof mutation.capture>,
    navigate: ReturnType<typeof captureNavigation> | null,
  ) => {
    assertCurrent(generation);
    const result = await mutation.mutateAsync({
      file,
      options: {
        ...captured,
        assertCurrent: () => assertCurrent(generation),
        beforeRegister: async () => {
          assertCurrent(generation);
          await captured.beforeRegister?.();
          assertCurrent(generation);
        },
      },
    });
    if (!current(generation)) {
      result.dispose();
      return;
    }
    const openResult = () => {
      if (!current(generation)) {
        result.dispose();
        return;
      }
      try {
        if (captured.hosted) {
          captured.hosted.runtime.scope.assertActive();
          navigate?.({
            screen: 'editor',
            workspaceId: result.workspaceId,
            ...(captured.hosted.origin?.linkId
              ? { linkId: captured.hosted.origin.linkId }
              : {}),
          });
        } else onImported(result.workspaceId);
      } catch (error) {
        result.dispose();
        failed(
          generation,
          result.committed
            ? new CommittedWorkspaceError(
                { ...result.committed, phase: 'completion' },
                error,
              )
            : error,
        );
      }
    };
    if (result.warnings.length) {
      pendingOpen.current = openResult;
      pendingRef.current = result;
      setPending(result);
    } else openResult();
  };
  const importFile = async (file: File) => {
    const generation = begin();
    if (generation === null) return;
    try {
      const navigate = hosted?.version === 2 ? captureNavigation() : null;
      const captured = mutation.capture();
      await run(file, generation, captured, navigate);
    } catch (error) {
      failed(generation, error);
    } finally {
      if (current(generation)) setBusy(false);
    }
  };
  const pick = async () => {
    const generation = begin();
    if (generation === null) return;
    try {
      const navigate = hosted?.version === 2 ? captureNavigation() : null;
      const captured = mutation.capture();
      const selection = await pickFiles({
        selection: 'single',
        filters: [{ label: 'Crystal', extensions: ['crystal'] }],
      });
      if (!current(generation)) return;
      if (selection.status === 'cancelled') return;
      if (selection.status === 'failed')
        throw new Error(
          selection.code === 'busy'
            ? 'Another file picker is already open.'
            : 'Could not open the file picker.',
        );
      const file = await selection.files[0].toFile();
      if (!current(generation)) return;
      await run(file, generation, captured, navigate);
    } catch (error) {
      failed(generation, error);
    } finally {
      if (current(generation)) setBusy(false);
    }
  };
  return {
    pending,
    incomplete,
    isImporting: busy,
    pick,
    importFile,
    discard,
    open: () => {
      const openResult = pendingOpen.current;
      pendingRef.current = null;
      pendingOpen.current = null;
      setPending(null);
      openResult?.();
    },
  };
}
