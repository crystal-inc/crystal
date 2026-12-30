import { devTrace } from '@repo/shared';
import { useMountEffect } from '@repo/shared/react';
import { useCrystalImport } from '@/features/crystal-file';
import { useHoldProgramAnimation } from '@/features/editor/core/hooks/useCanvasPreferences';
import { useImportDestination } from '@/features/workspace-dashboard/dashboard/components/BarImportMenu';
import { useNavigation } from '@/navigation/RouterProvider';
import type { WorkspaceId } from '@repo/workspace';
import {
  RequireWorkspaceCatalog,
  useTrashWorkspaceMutation,
} from '@/features/workspace-catalog';
import {
  abandonStarterCanvas,
  claimStarterCanvas,
  isStarterCanvasAbandoned,
  markWelcomeCanvas,
  settleStarterCanvas,
  useStarterCanvasRequest,
  useStarterCanvasWanted,
  useWelcomeCanvas,
} from './starterCanvasRequest';
import {
  prepareWelcomeCanvas,
  releaseWelcomeCanvas,
} from './prepareWelcomeCanvas';
import { warmEditor } from './warmEditor';

/**
 * Opens the welcome canvas for an account that has just finished its onboarding: a new file in
 * Drafts, imported as a dropped `.crystal` file is, so the tour starts on a live canvas.
 */
export function StarterCanvas() {
  const userId = useStarterCanvasRequest();
  return (
    <>
      {userId ? (
        // The file goes to the catalog; one that cannot open gives the canvas up.
        <RequireWorkspaceCatalog failed={() => <GiveUp />}>
          <OpenStarterCanvas userId={userId} />
        </RequireWorkspaceCatalog>
      ) : null}
      <WelcomeCanvasLive />
    </>
  );
}

/**
 * True while the welcome canvas is on its way and no editor is shown: the product then shows the
 * editor's loading surface, never the dashboard, until the canvas's route takes over.
 */
export function useOpeningStarterCanvas(): boolean {
  const wanted = useStarterCanvasWanted();
  const { route } = useNavigation();
  return wanted && route.screen !== 'editor';
}

/**
 * Back on the loading surface: gives the canvas up. It claims navigation, so an import that
 * would open the file on its own (a hosted one) no longer does.
 */
export function useAbandonStarterCanvas(): () => void {
  const { captureNavigation } = useNavigation();
  return () => {
    captureNavigation();
    abandonStarterCanvas();
  };
}

/**
 * Starts building the welcome canvas while an onboarding is open (`prepareWelcomeCanvas`), and
 * fetches what the editor will wait for to open it.
 */
export function PrepareStarterCanvas() {
  useMountEffect(() => {
    prepareWelcomeCanvas().catch((error: unknown) => {
      traceFailure('prepare', error);
    });
    warmEditor();
  });
  return null;
}

/** The product falls back to the dashboard; the failure is kept for Editor Devtools. */
function traceFailure(step: 'prepare' | 'open', error: unknown) {
  devTrace(`workspace.welcome-canvas.${step}-failed`, () => ({
    message: error instanceof Error ? error.message : String(error),
  }));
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

function GiveUp() {
  useMountEffect(() => {
    settleStarterCanvas();
  });
  return null;
}

function OpenStarterCanvas({ userId }: { userId: string }) {
  const { target, openEditor } = useImportDestination();
  const trash = useTrashWorkspaceMutation();
  const abandoned = () => isStarterCanvasAbandoned(userId);
  // A canvas given up (Back) is not opened: its file, once it exists, goes to the trash.
  const discard = (workspaceId: string) =>
    trash.mutateAsync(workspaceId as WorkspaceId);
  const importer = useCrystalImport(
    target.location,
    (workspaceId) => {
      if (!abandoned()) openEditor(workspaceId);
    },
    target.origin,
    target.disabled,
    'welcome',
  );
  const open = async () => {
    if (!claimStarterCanvas(userId)) return;
    try {
      const opened = await importer.importFile(await prepareWelcomeCanvas());
      if (!opened) return;
      if (abandoned()) await discard(opened);
      else markWelcomeCanvas(opened);
    } finally {
      settleStarterCanvas();
      releaseWelcomeCanvas();
    }
  };
  useMountEffect(() => {
    open().catch((error: unknown) => {
      traceFailure('open', error);
    });
  });
  return null;
}
