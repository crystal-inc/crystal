import { bundleWorkspaceDocument, fromWorkspace } from '@repo/crystal-format';
import type { WorkspaceDoc } from '@repo/workspace';
import { runBackgroundTask } from '@/shared/background/runBackgroundTask';
import { packCrystalFileTask } from './background/packCrystalFile';

/**
 * The document as it is now, as the bytes of a `.crystal` file. Only reading
 * the document takes the caller's thread; the container is written in the
 * background.
 */
export async function packCrystalFile(
  doc: WorkspaceDoc,
  readVisibleImage?: (key: string) => Uint8Array | undefined,
): Promise<Uint8Array> {
  return runBackgroundTask(
    packCrystalFileTask,
    await bundleWorkspaceDocument(doc, fromWorkspace(doc), readVisibleImage),
  );
}
