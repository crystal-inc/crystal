export const PRODUCT_TOUR_END = 3;
export type ProductTourStep = 0 | 1 | 2;

export type ProductTourState = {
  expansion: number;
  step: ProductTourStep;
  active: boolean;
};

export function getProductTourStepProgress(step: ProductTourStep): number {
  // Park the final scene at the end of the sticky region, ready to scroll out.
  return step === 2 ? PRODUCT_TOUR_END - 0.01 : step + 0.12;
}

export function getProductTourState(progress: number): ProductTourState {
  const expansion = Number(progress > 0);
  const step = Math.min(
    2,
    Math.max(0, Math.floor(progress)),
  ) as ProductTourStep;
  return {
    expansion,
    step,
    active: progress > 0 && progress < PRODUCT_TOUR_END,
  };
}
