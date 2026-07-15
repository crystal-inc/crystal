import { useId } from "react";
import { Toggle } from "@repo/ui-kit/inputs/Toggle";
import { useCanvasAccessibilityStore } from "@/features/editor/core/accessibility/canvasAccessibilityStore";

const ACCESSIBLE_NAME = "Adapt canvas for screen readers";

export function CanvasAccessibilityPreference() {
  const inputId = useId();
  const enabled = useCanvasAccessibilityStore((state) => state.enabled);
  const setEnabled = useCanvasAccessibilityStore((state) => state.setEnabled);

  return (
    <div className="flex items-center justify-between gap-3 text-section-label text-foreground-secondary">
      <label htmlFor={inputId}>{ACCESSIBLE_NAME}</label>
      <Toggle id={inputId} checked={enabled} onChange={setEnabled} />
    </div>
  );
}
