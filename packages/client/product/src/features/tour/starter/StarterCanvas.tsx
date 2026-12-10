import { useMountEffect } from '@repo/shared/react';
import { useCrystalImport } from '@/features/crystal-file';
import { useImportDestination } from '@/features/workspace-dashboard/dashboard/components/BarImportMenu';
import {
  claimStarterCanvas,
  settleStarterCanvas,
  useStarterCanvasRequest,
} from './starterCanvasRequest';
import { prepareWelcomeCanvas } from './prepareWelcomeCanvas';

/**
 * Opens the welcome canvas for an account that has just finished its onboarding: a new file in
 * Drafts, imported as a dropped `.crystal` file is, so the tour starts on a live canvas.
 */
export function StarterCanvas() {
  const userId = useStarterCanvasRequest();
  return userId ? <OpenStarterCanvas userId={userId} /> : null;
}

/** Starts building the welcome canvas while an onboarding is open (`prepareWelcomeCanvas`). */
export function PrepareStarterCanvas() {
  useMountEffect(() => {
    prepareWelcomeCanvas().catch((error: unknown) => {
      console.error('Welcome canvas failed to load:', error);
    });
  });
  return null;
}

function OpenStarterCanvas({ userId }: { userId: string }) {
  const { target, openEditor } = useImportDestination();
  const importer = useCrystalImport(
    target.location,
    openEditor,
    target.origin,
    target.disabled,
  );
  const open = async () => {
    if (!claimStarterCanvas(userId)) return;
    try {
      await importer.importFile(await prepareWelcomeCanvas());
    } finally {
      settleStarterCanvas();
    }
  };
  useMountEffect(() => {
    open().catch((error: unknown) => {
      console.error('Welcome canvas failed to open:', error);
    });
  });
  return null;
}
