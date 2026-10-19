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
import { workspacePreviewRendererVersion } from '../config';
import { previewViewFor } from './previewViewFor';
import { useAppThemeStore } from '@/shared/stores/theme';
import type { Theme } from '@/shared/types/theme';

interface UseWorkspacePreviewOptions {
  enabled?: boolean;
  onPreview?: (preview: WorkspacePreviewView) => void;
}

export function useWorkspacePreview(
  workspaceId: WorkspaceId,
  { enabled = true, onPreview }: UseWorkspacePreviewOptions = {},
) {
  const {
    repository,
    urlRegistry,
    queryOptions,
    policy,
    scopeKey,
    assertActive,
  } = useWorkspacePreviewRuntime();
  const theme = useAppThemeStore((state) => state.theme);
  const consumer = workspacePreviewQueryKeys.consumer(
    workspaceId,
    theme,
    scopeKey,
  );
  return useQuery({
    queryKey: workspacePreviewQueryKeys.detail(workspaceId, theme, scopeKey),
    queryFn: async (): Promise<WorkspacePreviewView> => {
      assertActive?.();
      debugWorkspacePreview('query.start', { workspaceId });
      const manifest = await repository.getManifest(workspaceId, Date.now());
      assertActive?.();
      debugWorkspacePreview('query.manifest', {
        workspaceId,
        status: manifest?.status ?? 'missing',
        targetRevision: manifest?.targetRevision ?? null,
        renderedRevision: manifest?.renderedRevision ?? null,
        hasReference: Boolean(manifest?.reference),
      });
      if (!manifest) {
        urlRegistry.release(consumer);
        const preview = {
          src: null,
          hasPreview: false,
          needsRepair: policy !== 'hosted-passive',
          status: 'missing',
        } satisfies WorkspacePreviewView;
        onPreview?.(preview);
        return preview;
      }
      const preview = await readPreviewView(
        manifest,
        consumer,
        repository,
        urlRegistry,
        theme,
        policy,
        assertActive,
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
    refetchOnMount: 'always',
    enabled,
  });
}

async function readPreviewView(
  manifest: WorkspacePreviewManifest,
  consumer: string,
  repository: Pick<WorkspacePreviewRepository, 'readAsset'>,
  urlRegistry: ReturnType<typeof useWorkspacePreviewRuntime>['urlRegistry'],
  theme: Theme,
  policy?: 'hosted-passive',
  assertActive?: () => void,
): Promise<WorkspacePreviewView> {
  if (
    policy === 'hosted-passive' &&
    (manifest.status !== 'fresh' || manifest.rendererVersion !== '4:light')
  ) {
    urlRegistry.release(consumer);
    return previewViewFor(manifest, null, theme, policy);
  }
  // The canvas colour is baked into the JPEG. Hide images from another theme
  // or renderer version while a matching preview is generated.
  if (
    policy !== 'hosted-passive' &&
    manifest.rendererVersion !== workspacePreviewRendererVersion(theme)
  ) {
    urlRegistry.release(consumer);
    return previewViewFor(manifest, null, theme, policy);
  }
  if (!manifest.reference) {
    urlRegistry.release(consumer);
    return previewViewFor(manifest, null, theme, policy);
  }
  let asset = null;
  if (policy === 'hosted-passive' || !manifest.reference.startsWith('https:')) {
    try {
      asset = await repository.readAsset(manifest.reference);
      assertActive?.();
      debugWorkspacePreview('query.asset', {
        reference: manifest.reference,
        found: asset !== null,
        byteLength: asset?.bytes.byteLength ?? 0,
      });
    } catch (error) {
      assertActive?.();
      debugWorkspacePreview('query.asset.failed', {
        reference: manifest.reference,
        error: error instanceof Error ? error.message : String(error),
      });
      urlRegistry.release(consumer);
    }
  }
  assertActive?.();
  return previewViewFor(
    manifest,
    urlRegistry.resolve(manifest.reference, asset, consumer),
    theme,
    policy,
  );
}
