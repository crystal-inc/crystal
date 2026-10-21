import type { BenchSceneId } from '../buildBenchScene';
import type { ModernBenchSceneId } from '../modern/catalog';

/**
 * The stress scenes every local developer finds as ordinary workspaces in a
 * "Performance" project. The local development server stores one document per
 * scene and account; the editor opens them like any other workspace.
 *
 * `modern-100k` is about 136 MiB, over the production document limit
 * (128 MiB); the development stack raises that limit for it (`DOCUMENT_MAX_MIB`
 * in `scripts/dev-stack.ts`).
 */
export const BENCH_WORKSPACE_SCENES = [
  { sceneId: 'modern-1k', name: 'Modern · 1k' },
  { sceneId: 'modern-10k', name: 'Modern · 10k' },
  { sceneId: 'modern-100k', name: 'Modern · 100k' },
  { sceneId: 'effects-2k', name: 'Effects · 2k' },
  { sceneId: 'effects-layered-1k', name: 'Layer blur · 1k' },
  { sceneId: 'effects-backdrop-500', name: 'Backdrop blur · 500' },
] as const satisfies readonly {
  sceneId: ModernBenchSceneId | BenchSceneId;
  name: string;
}[];

export type BenchWorkspaceSceneId =
  (typeof BENCH_WORKSPACE_SCENES)[number]['sceneId'];

export const BENCH_PROJECT_NAME = 'Performance';

/**
 * Identities are a prefix plus the owning account's id, so the server that
 * stores a scene and the editor that opens it name the same document without
 * asking each other. The prefixes travel to the server in the template manifest.
 */
export const BENCH_PROJECT_ID_PREFIX = 'bench-project-';
export const benchWorkspaceIdPrefix = (sceneId: BenchWorkspaceSceneId) =>
  `bench-${sceneId}-`;

export function benchWorkspaceId(
  userId: string,
  sceneId: BenchWorkspaceSceneId,
): string {
  return benchWorkspaceIdPrefix(sceneId) + userId;
}

export function isBenchWorkspaceScene(
  sceneId: string,
): sceneId is BenchWorkspaceSceneId {
  return BENCH_WORKSPACE_SCENES.some((scene) => scene.sceneId === sceneId);
}
