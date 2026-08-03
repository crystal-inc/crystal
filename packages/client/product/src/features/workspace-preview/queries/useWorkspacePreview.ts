import { useQuery } from '@tanstack/react-query';
import type {
  WorkspaceId,
  WorkspacePreviewManifest,
  WorkspacePreviewRepository,
} from '@repo/workspace';
import {
  type WorkspacePreviewView,
  useWorkspacePreviewRuntime,
} from '../context/WorkspacePreviewRuntimeContext';
import { workspacePreviewQueryKeys } from './queryKeys';
import { debugWorkspacePreview } from '../debug';

interface UseWorkspacePreviewOptions {
  enabled?: boolean;
  onPreview?: (preview: WorkspacePreviewView) => void;
}

export function useWorkspacePreview(
  workspaceId: WorkspaceId,
  { enabled = true, onPreview }: UseWorkspacePreviewOptions = {},
) {
  const { repository, urlRegistry, queryOptions } = useWorkspacePreviewRuntime();
  return useQuery({
    queryKey: workspacePreviewQueryKeys.detail(workspaceId),
    queryFn: async (): Promise<WorkspacePreviewView> => {
      debugWorkspacePreview('query.start', { workspaceId });
      const manifest = await repository.getManifest(workspaceId, Date.now());
      debugWorkspacePreview('query.manifest', {
        workspaceId,
        status: manifest?.status ?? 'missing',
        targetRevision: manifest?.targetRevision ?? null,
        renderedRevision: manifest?.renderedRevision ?? null,
        hasReference: Boolean(manifest?.reference),
      });
      if (!manifest) {
        urlRegistry.release(workspaceId);
        const preview = {
          src: null,
          hasPreview: false,
          needsRepair: true,
          status: 'missing',
        } satisfies WorkspacePreviewView;
        onPreview?.(preview);
        return preview;
      }
      const preview = await readPreviewView(
        manifest,
        workspaceId,
        repository,
        urlRegistry,
      );
      debugWorkspacePreview('query.result', {
        workspaceId,
        status: preview.status,
        hasPreview: preview.hasPreview,
        needsRepair: preview.needsRepair,
      });
      onPreview?.(preview);
      return preview;
    },
    ...queryOptions,
    enabled,
  });
}

async function readPreviewView(
  manifest: WorkspacePreviewManifest,
  consumer: string,
  repository: Pick<WorkspacePreviewRepository, 'readAsset'>,
  urlRegistry: ReturnType<typeof useWorkspacePreviewRuntime>['urlRegistry'],
): Promise<WorkspacePreviewView> {
  if (!manifest.reference) {
    urlRegistry.release(consumer);
    return viewFor(manifest, null);
  }
  let asset = null;
  if (!manifest.reference.startsWith('https:')) {
    try {
      asset = await repository.readAsset(manifest.reference);
      debugWorkspacePreview('query.asset', {
        reference: manifest.reference,
        found: asset !== null,
        byteLength: asset?.bytes.byteLength ?? 0,
      });
    } catch (error) {
      debugWorkspacePreview('query.asset.failed', {
        reference: manifest.reference,
        error: error instanceof Error ? error.message : String(error),
      });
      urlRegistry.release(consumer);
    }
  }
  return viewFor(
    manifest,
    urlRegistry.resolve(manifest.reference, asset, consumer),
  );
}

function viewFor(
  manifest: WorkspacePreviewManifest,
  src: string | null,
): WorkspacePreviewView {
  const hasPreview = src !== null;
  return {
    src,
    hasPreview,
    needsRepair: !hasPreview || manifest.status !== 'fresh',
    status: manifest.status,
  };
}
