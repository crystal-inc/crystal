import type { PlaceholderAppearance } from '@repo/workspace/operations';

/**
 * A loading skeleton drawn by the canvas itself: the whole frame in a quiet
 * grey with a sheen sweeping across it, in world units so it reads the same at
 * any zoom.
 */
const SKELETON_SOURCE = `
half4 main(float2 p) {
  float d = (p.x + p.y * 0.25) / (size.x + size.y * 0.25);
  float t = fract(time / 1.8) * 1.6 - 0.3;
  float sheen = exp(-(d - t) * (d - t) / 0.004);
  float3 base = float3(0.925, 0.929, 0.941);
  float3 lit = float3(0.969, 0.973, 0.980);
  return half4(half3(mix(base, lit, sheen)), 1.0);
}
`;

/**
 * The skeleton an import's placeholders show. The program's id is the import's
 * own (random, since peers and other imports write to the same document), so
 * removing it at the end never takes another import's skeleton away.
 */
export function importSkeleton(): PlaceholderAppearance {
  const program = {
    id: `crystal-import-skeleton-${crypto.randomUUID()}`,
    name: 'Import skeleton',
    role: 'fill' as const,
    source: SKELETON_SOURCE,
    inputs: [],
  };
  return {
    programs: [program],
    fill: () => ({
      paint: { type: 'program', programId: program.id, inputs: {} },
      opacity: 1,
      visible: true,
    }),
  };
}
