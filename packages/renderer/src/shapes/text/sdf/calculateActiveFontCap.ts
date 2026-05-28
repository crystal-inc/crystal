// Empirically calibrated against typical (family, weight, italic) tuple
// atlas size with the eager-subset bake — Phase 0 Spike 6. Not the
// worst-case 16MB maxed-page cost; the allocator sizes pages to actual
// glyph count.
export const AVG_FONT_GPU_MB = 6;

const HARD_CAP_BUDGET_MB = 150;
const MB_PER_GB_BUDGET = 25;
const FALLBACK_DEVICE_MEMORY_GB = 4;
const MIN_CAP = 8;
const MAX_CAP = 25;

export function calculateActiveFontCap(): number {
  // `navigator.deviceMemory` is unavailable on Safari + Firefox; 4GB is the
  // conservative fallback (matches Chrome's median desktop reading). Guard
  // against non-finite values (spoofed/malformed) by falling through to it.
  const raw = (globalThis as { navigator?: { deviceMemory?: number } }).navigator?.deviceMemory;
  const deviceMemoryGB = Number.isFinite(raw) && raw! > 0 ? raw! : FALLBACK_DEVICE_MEMORY_GB;
  const targetBudgetMB = Math.min(HARD_CAP_BUDGET_MB, deviceMemoryGB * MB_PER_GB_BUDGET);
  const computed = Math.floor(targetBudgetMB / AVG_FONT_GPU_MB);
  return Math.max(MIN_CAP, Math.min(MAX_CAP, computed));
}
