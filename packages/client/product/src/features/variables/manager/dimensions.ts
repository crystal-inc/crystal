/**
 * Expanded VariableManager modal dimensions in px — mirror the literal
 * `w-[560px] h-[480px]` Tailwind classes on the Dialog in `VariableManager.tsx`
 * (Tailwind reads only literal arbitrary-value classes, so the className can't
 * import these). They feed the on-screen anchor clamp
 * (`anchorBesideTriggerFullyOnScreen`) so the pop-out opens fully in view.
 *
 * A drift-guard test (`managerDimensions.test.ts`) pins them to 560 / 480, so
 * changing the size here without the className — or vice-versa — fails CI.
 */
export const MANAGER_MODAL_W = 560;
export const MANAGER_MODAL_H = 480;
