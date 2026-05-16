/**
 * Thin shim: delegates AI bridge setup to @repo/ai's installAi().
 * Task 15 will delete this file and move the call into useBootstrapWorkspace.
 */
import type { WorkspaceDoc } from '@repo/workspace';
import type { PresenceProvider } from '@repo/renderer';
import { installAi } from '@repo/ai';
import { env } from '@/env';
import { createWorkspaceSurface } from '@/features/workspace-surface';

export async function setupAiBridge(
  doc: WorkspaceDoc,
  presence: PresenceProvider,
): Promise<void> {
  // For MVP1, the workspace signal stays open. A later task will wire actual
  // workspace exit (e.g., user switches docs / closes tab) into this controller.
  const controller = new AbortController();
  const surface = createWorkspaceSurface(doc, presence, controller.signal);

  installAi(surface, {
    providers: env.VITE_MOONSHOT_API_KEY
      ? { moonshot: { apiKey: env.VITE_MOONSHOT_API_KEY } }
      : {},
  });
}
