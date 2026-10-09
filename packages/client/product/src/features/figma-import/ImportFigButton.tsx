import {
  CommittedWorkspaceError,
  CommittedWorkspaceRecovery,
  type ResourceOrigin,
} from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { useRef, useState, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { FileUp } from '@repo/ui-kit/icons';
import type { WorkspaceLocation } from '@repo/workspace';
import { ImportWarningsSummary } from '@/shared/components/ImportWarningsSummary';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';
import { notifyFailure } from '@/shared/notifyFailure';
import type { FigmaImportResult } from './importFigFile';
import { useImportFigFileMutation } from './mutations/useImportFigFileMutation';

interface ImportFigButtonProps {
  onImported: (workspaceId: string) => void;
  location: WorkspaceLocation;
  origin?: ResourceOrigin;
  disabled?: boolean;
  children?: ReactNode;
}

export function ImportFigButton({
  onImported,
  location,
  origin,
  disabled = false,
  children = 'Import .fig',
}: ImportFigButtonProps) {
  const [pending, setPending] = useState<FigmaImportResult | null>(null);
  const pendingRef = useRef<FigmaImportResult | null>(null);
  const mountedRef = useRef(true);
  const importGenerationRef = useRef(0);

  const importMutation = useImportFigFileMutation(location, origin);
  const { captureNavigation } = useNavigation();
  const [busy, setBusy] = useState(false);
  const [incomplete, setIncomplete] = useState<CommittedWorkspaceError | null>(
    null,
  );
  const incompleteRef = useRef<CommittedWorkspaceError | null>(null);
  const pendingOpen = useRef<(() => void) | null>(null);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  useMountEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pendingOpen.current = null;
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

  const openPendingImport = () => pendingOpen.current?.();

  const handleImport = async () => {
    if (busy || disabledRef.current || incompleteRef.current) return;
    const generation = ++importGenerationRef.current;
    setBusy(true);
    pendingRef.current?.dispose();
    pendingRef.current = null;
    pendingOpen.current = null;
    setPending(null);
    const current = () =>
      mountedRef.current &&
      generation === importGenerationRef.current &&
      !disabledRef.current;
    try {
      const captured = importMutation.capture();
      const navigate = captured.hosted ? captureNavigation() : null;
      const assertCurrent = () => {
        if (!current()) throw new Error('Import attempt ended.');
        captured.hosted?.runtime.scope.assertActive();
      };
      assertCurrent();
      const files = await pickFilesWithFeedback({
        selection: 'single',
        filters: [{ label: 'Figma', extensions: ['fig'] }],
      });
      assertCurrent();
      if (!files) return;
      const file = await files[0].toFile();
      assertCurrent();
      importMutation.reset();
      const result = await importMutation.mutateAsync({
        file,
        options: { ...captured, assertCurrent },
      });
      if (!current()) {
        result.dispose();
        return;
      }
      const openResult = () => {
        try {
          assertCurrent();
          pendingRef.current = null;
          pendingOpen.current = null;
          setPending(null);
          if (captured.hosted)
            navigate?.({
              screen: 'editor',
              workspaceId: result.workspaceId,
              ...(captured.hosted.origin?.linkId
                ? { linkId: captured.hosted.origin.linkId }
                : {}),
            });
          else onImported(result.workspaceId);
        } catch (error) {
          result.dispose();
          if (current() && result.committed) {
            const failure = new CommittedWorkspaceError(
              { ...result.committed, phase: 'completion' },
              error,
            );
            incompleteRef.current = failure;
            setIncomplete(failure);
          }
        }
      };
      pendingOpen.current = openResult;
      if (result.warnings.length > 0) {
        pendingRef.current = result;
        setPending(result);
      } else openResult();
    } catch (error) {
      if (current()) {
        if (error instanceof CommittedWorkspaceError) {
          incompleteRef.current = error;
          setIncomplete(error);
        } else {
          console.error('.fig import error:', error);
          notifyFailure(error, 'Import failed');
        }
      }
    } finally {
      if (mountedRef.current && generation === importGenerationRef.current)
        setBusy(false);
    }
  };

  return (
    <>
      <Button
        icon={<FileUp aria-hidden='true' size={15} />}
        onClick={() => void handleImport()}
        disabled={disabled || busy || importMutation.isPending || !!incomplete}
      >
        {importMutation.isPending ? 'Importing…' : children}
      </Button>

      {incomplete ? (
        <CommittedWorkspaceRecovery
          error={incomplete}
          anotherLabel='Import another file'
          onAnother={() => {
            incompleteRef.current = null;
            setIncomplete(null);
            importMutation.reset();
          }}
        />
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
