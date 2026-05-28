// Empirically calibrated against typical (family, weight, italic) tuple
// atlas size with the eager-subset bake — Phase 0 Spike 6. Not the
// worst-case 16MB maxed-page cost; the allocator sizes pages to actual
// glyph count.
export const AVG_FONT_GPU_MB = 6;

const HARD_CAP_BUDGET_MB = 150;
const MIN_CAP = 8;
const MAX_CAP = 25;

export function calculateActiveFontCap(): number {
  // `navigator.deviceMemory` is unavailable on Safari + Firefox; 4GB is the
  // conservative fallback (matches Chrome's median desktop reading).
  const deviceMemoryGB =
    (globalThis as { navigator?: { deviceMemory?: number } }).navigator?.deviceMemory ?? 4;
  const targetBudgetMB = Math.min(HARD_CAP_BUDGET_MB, deviceMemoryGB * 25);
  const computed = Math.floor(targetBudgetMB / AVG_FONT_GPU_MB);
  return Math.max(MIN_CAP, Math.min(MAX_CAP, computed));
}
