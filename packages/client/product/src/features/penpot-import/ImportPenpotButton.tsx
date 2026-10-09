import {
  CommittedWorkspaceError,
  CommittedWorkspaceRecovery,
  type ResourceOrigin,
} from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { FileUp } from '@repo/ui-kit/icons';
import type { WorkspaceLocation } from '@repo/workspace';
import { ImportWarningsSummary } from '@/shared/components/ImportWarningsSummary';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';
import { notifyFailure } from '@/shared/notifyFailure';
import type { PenpotImportResult } from './importPenpotFile';
import { useImportPenpotFileMutation } from './mutations/useImportPenpotFileMutation';

interface ImportPenpotButtonProps {
  readonly onImported: (workspaceId: string) => void;
  readonly location: WorkspaceLocation;
  readonly origin?: ResourceOrigin;
  readonly disabled?: boolean;
}

export function ImportPenpotButton({
  onImported,
  location,
  origin,
  disabled = false,
}: ImportPenpotButtonProps) {
  const [pending, setPending] = useState<PenpotImportResult | null>(null);
  const pendingRef = useRef<PenpotImportResult | null>(null);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  const mutation = useImportPenpotFileMutation(location, origin);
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

  const open = () => pendingOpen.current?.();

  const handleImport = async () => {
    if (busy || disabledRef.current || incompleteRef.current) return;
    const generation = ++generationRef.current;
    setBusy(true);
    pendingRef.current?.dispose();
    pendingRef.current = null;
    pendingOpen.current = null;
    setPending(null);
    const current = () =>
      mountedRef.current &&
      generation === generationRef.current &&
      !disabledRef.current;
    try {
      const captured = mutation.capture();
      const navigate = captured.hosted ? captureNavigation() : null;
      const assertCurrent = () => {
        if (!current()) throw new Error('Import attempt ended.');
        captured.hosted?.runtime.scope.assertActive();
      };
      assertCurrent();
      const files = await pickFilesWithFeedback({
        selection: 'single',
        filters: [{ label: 'Penpot', extensions: ['penpot'] }],
      });
      assertCurrent();
      if (!files) return;
      const file = await files[0].toFile();
      assertCurrent();
      mutation.reset();
      const result = await mutation.mutateAsync({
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
          console.error('.penpot import error:', error);
          notifyFailure(error, 'Import failed');
        }
      }
    } finally {
      if (mountedRef.current && generation === generationRef.current)
        setBusy(false);
    }
  };

  return (
    <>
      <Button
        icon={<FileUp aria-hidden='true' size={15} />}
        onClick={() => void handleImport()}
        disabled={disabled || busy || mutation.isPending || !!incomplete}
      >
        {mutation.isPending ? 'Importing…' : 'Import .penpot'}
      </Button>
      {incomplete ? (
        <CommittedWorkspaceRecovery
          error={incomplete}
          anotherLabel='Import another file'
          onAnother={() => {
            incompleteRef.current = null;
            setIncomplete(null);
            mutation.reset();
          }}
        />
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
