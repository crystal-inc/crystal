import { useMountEffect } from '@repo/shared/react';
import { useCrystalImport } from '@/features/crystal-file';
import { useHoldProgramAnimation } from '@/features/editor/core/hooks/useCanvasPreferences';
import { useImportDestination } from '@/features/workspace-dashboard/dashboard/components/BarImportMenu';
import { useNavigation } from '@/navigation/RouterProvider';
import {
  claimStarterCanvas,
  markWelcomeCanvas,
  settleStarterCanvas,
  useStarterCanvasRequest,
  useWelcomeCanvas,
} from './starterCanvasRequest';
import { prepareWelcomeCanvas } from './prepareWelcomeCanvas';
import { warmEditor } from './warmEditor';

/**
 * Opens the welcome canvas for an account that has just finished its onboarding: a new file in
 * Drafts, imported as a dropped `.crystal` file is, so the tour starts on a live canvas.
 */
export function StarterCanvas() {
  const userId = useStarterCanvasRequest();
  return (
    <>
      {userId ? <OpenStarterCanvas userId={userId} /> : null}
      <WelcomeCanvasLive />
    </>
  );
}

/**
 * True while the welcome canvas is on its way and no editor is shown: the product then shows the
 * editor's loading surface, never the dashboard, until the canvas's route takes over.
 */
export function useOpeningStarterCanvas(): boolean {
  const userId = useStarterCanvasRequest();
  const { route } = useNavigation();
  return userId !== null && route.screen !== 'editor';
}

/**
 * Starts building the welcome canvas while an onboarding is open (`prepareWelcomeCanvas`), and
 * fetches what the editor will wait for to open it.
 */
export function PrepareStarterCanvas() {
  useMountEffect(() => {
    prepareWelcomeCanvas().catch((error: unknown) => {
      console.error('Welcome canvas failed to load:', error);
    });
    warmEditor();
  });
  return null;
}

/** The welcome canvas plays its programs whenever it is open, whatever the saved mode. */
function WelcomeCanvasLive() {
  const welcome = useWelcomeCanvas();
  const { route } = useNavigation();
  const open =
    welcome !== null &&
    route.screen === 'editor' &&
    route.workspaceId === welcome;
  return open ? <HoldLive key={welcome} /> : null;
}

function HoldLive() {
  useHoldProgramAnimation();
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
      const opened = await importer.importFile(await prepareWelcomeCanvas());
      if (opened) markWelcomeCanvas(opened);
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
