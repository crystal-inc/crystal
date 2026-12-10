import { useMountEffect } from '@repo/shared/react';
import { useCrystalImport } from '@/features/crystal-file';
import { useCatalogNavigation } from '@/features/workspace-catalog';
import { useImportDestination } from '@/features/workspace-dashboard/dashboard/components/BarImportMenu';
import {
  claimStarterCanvas,
  settleStarterCanvas,
  useStarterCanvasRequest,
} from './starterCanvasRequest';
import { WELCOME_COVER_ID } from './welcomeCover';

/**
 * Opens the welcome canvas for an account that has just finished its onboarding: a new file in
 * Drafts, imported as a dropped `.crystal` file is, so the tour starts on a live canvas.
 */
export function StarterCanvas() {
  const userId = useStarterCanvasRequest();
  return userId ? <OpenStarterCanvas userId={userId} /> : null;
}

function OpenStarterCanvas({ userId }: { userId: string }) {
  const { target } = useImportDestination();
  const { navigate } = useCatalogNavigation();
  // Opens framed on the Cover, the rest of the brand one zoom-out away.
  const openEditor = (workspaceId: string) =>
    navigate({ screen: 'editor', workspaceId, focusNodeId: WELCOME_COVER_ID });
  const importer = useCrystalImport(
    target.location,
    openEditor,
    target.origin,
    target.disabled,
  );
  const open = async () => {
    if (!claimStarterCanvas(userId)) return;
    try {
      // Loaded only here: no other account ever needs the canvas's source.
      const { welcomeCanvasFile } = await import('./welcomeCanvas');
      await importer.importFile(welcomeCanvasFile());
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
