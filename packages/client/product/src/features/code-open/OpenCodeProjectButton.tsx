import { useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { notify } from '@repo/ui-kit/feedback/notify';
import { Code } from '@repo/ui-kit/icons';
import type { NewFileImporter } from '@/features/import-jobs/ui/useNewFileImport';
import { notifyFailure } from '@/shared/notifyFailure';
import { codeOpenStatus, openCodeProject } from './codeOpenService';
import { useCodeOpenAvailable } from './queries/useCodeOpenAvailable';

interface OpenCodeProjectButtonProps {
  /** The page's `.crystal` import flow: an opened project arrives as one. */
  readonly importer: NewFileImporter;
  readonly disabled?: boolean;
}

/**
 * "Open code project": pick a project folder and get its screens as a new file. Shown only while
 * the local code project service answers.
 */
export function OpenCodeProjectButton({
  importer,
  disabled = false,
}: OpenCodeProjectButtonProps) {
  const available = useCodeOpenAvailable();
  const [step, setStep] = useState<string | null>(null);

  if (!available) return null;

  const run = async () => {
    setStep('Choose a folder…');
    // The service reports what it is doing while the one request is open.
    const poll = window.setInterval(() => {
      void codeOpenStatus().then((status) => {
        if (status?.busy)
          setStep(`${describe(status.step)} ${status.seconds}s`);
      });
    }, 1000);
    try {
      const opened = await openCodeProject();
      if (!opened) return;
      const { summary } = opened;
      notify(
        `${summary.name}: ${summary.screens} of ${summary.found} screens in ${summary.seconds}s` +
          (summary.left > 0
            ? `. ${summary.left} more did not fit in one file.`
            : '.'),
      );
      await importer.importFile(opened.file);
    } catch (error) {
      notifyFailure(error, 'The code project could not be opened.');
    } finally {
      window.clearInterval(poll);
      setStep(null);
    }
  };

  return (
    <Button
      icon={<Code aria-hidden='true' size={15} />}
      onClick={() => void run()}
      disabled={disabled || step !== null}
      aria-busy={step !== null}
    >
      {step ?? 'Open code project'}
    </Button>
  );
}

function describe(step: string): string {
  if (step.startsWith('waiting')) return 'Choose a folder…';
  if (step.startsWith('reading')) return 'Reading the code…';
  if (step.startsWith('drawing')) return 'Drawing screens…';
  return 'Opening…';
}
