import { useState } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { NewFileImporter } from '@/features/import-jobs/ui/useNewFileImport';
import { getClientHost, type CodeOpenSummary } from '@/platform';
import { notifyFailure } from '@/shared/notifyFailure';
import { useCodeOpenAvailable } from './queries/useCodeOpenAvailable';

const STATUS_POLL_MS = 1000;

export interface OpenCodeProject {
  /** What the service is doing, in words, while a project is being opened. */
  readonly step: string | null;
  open(): Promise<void>;
}

/** Opens a code project's screens as a new file; `null` while the service for it does not run. */
export function useOpenCodeProject(
  importer: NewFileImporter,
): OpenCodeProject | null {
  const available = useCodeOpenAvailable();
  const [step, setStep] = useState<string | null>(null);
  const service = getClientHost().codeOpen;
  if (!service || !available) return null;

  const open = async () => {
    setStep('Choose a folder…');
    // The service reports what it is doing while the one request is open.
    const poll = window.setInterval(() => {
      void service.status().then((status) => {
        if (status?.busy)
          setStep(`${describe(status.step)} ${status.seconds}s`);
      });
    }, STATUS_POLL_MS);
    try {
      const opened = await service.open();
      if (!opened) return;
      notify(outcome(opened.summary));
      await importer.importFile(opened.file);
    } catch (error) {
      notifyFailure(error, 'The code project could not be opened.');
    } finally {
      window.clearInterval(poll);
      setStep(null);
    }
  };
  return { step, open };
}

function outcome(summary: CodeOpenSummary): string {
  const { name, screens, found, seconds, left } = summary;
  return (
    `${name}: ${screens} of ${found} screens in ${seconds}s` +
    (left > 0 ? `. ${left} more did not fit in one file.` : '.')
  );
}

function describe(step: string): string {
  if (step.startsWith('waiting')) return 'Choose a folder…';
  if (step.startsWith('reading')) return 'Reading the code…';
  if (step.startsWith('drawing')) return 'Drawing screens…';
  return 'Opening…';
}
