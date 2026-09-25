/** Authored node counts; instances expand to additional render elements. */
export const MODERN_BENCH_SCENES = {
  'modern-1k': { nodes: 1_000, boards: 9, label: 'Modern · 1k' },
  'modern-10k': { nodes: 10_000, boards: 99, label: 'Modern · 10k' },
  'modern-100k': { nodes: 100_000, boards: 999, label: 'Modern · 100k' },
} as const;

export type ModernBenchSceneId = keyof typeof MODERN_BENCH_SCENES;
export const MODERN_BENCH_VERSION = 1;

export function isModernBenchScene(id: string): id is ModernBenchSceneId {
  return Object.hasOwn(MODERN_BENCH_SCENES, id);
}

export function modernBoardPosition(index: number) {
  return { x: (index % 10) * 1480, y: Math.floor(index / 10) * 1940 };
}
