import { useRef, useState } from "react";
import { useViewportStore } from "@/features/editor/core/stores/viewport";

export interface E2EPendingClipboardPrecondition {
  readonly kind: "plain-text";
  readonly text: string;
}

let pendingClipboardPrecondition: E2EPendingClipboardPrecondition | null = null;

export function getPendingE2EClipboardPrecondition(): E2EPendingClipboardPrecondition | null {
  return pendingClipboardPrecondition;
}

export function setPendingE2EClipboardPrecondition(
  precondition: E2EPendingClipboardPrecondition,
): void {
  pendingClipboardPrecondition = { ...precondition };
}

export function clearPendingE2EClipboardPrecondition(): void {
  pendingClipboardPrecondition = null;
}

export function E2ECreationSetupControls() {
  const viewportXRef = useRef<HTMLInputElement>(null);
  const viewportYRef = useRef<HTMLInputElement>(null);
  const viewportScaleRef = useRef<HTMLInputElement>(null);
  const clipboardTextRef = useRef<HTMLInputElement>(null);
  const [viewportX, setViewportX] = useState("0");
  const [viewportY, setViewportY] = useState("0");
  const [viewportScale, setViewportScale] = useState("1");
  const [clipboardText, setClipboardText] = useState("");

  const applyViewport = () => {
    const x = Number(viewportX);
    const y = Number(viewportY);
    const scale = Number(viewportScale);
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(scale) ||
      scale <= 0
    ) {
      return;
    }
    useViewportStore.getState().setViewport({ x, y, scale });
  };

  return (
    <div className="fixed bottom-0 left-2 z-[2147483647] flex opacity-[0.01]">
      <input
        ref={viewportXRef}
        type="number"
        aria-label="E2E viewport x"
        className="size-1"
        value={viewportX}
        onChange={(event) => setViewportX(event.currentTarget.value)}
      />
      <button
        type="button"
        aria-label="Focus E2E viewport x"
        className="size-1 border-0 p-0"
        onClick={() => viewportXRef.current?.focus()}
      />
      <input
        ref={viewportYRef}
        type="number"
        aria-label="E2E viewport y"
        className="size-1"
        value={viewportY}
        onChange={(event) => setViewportY(event.currentTarget.value)}
      />
      <button
        type="button"
        aria-label="Focus E2E viewport y"
        className="size-1 border-0 p-0"
        onClick={() => viewportYRef.current?.focus()}
      />
      <input
        ref={viewportScaleRef}
        type="number"
        min="0"
        step="any"
        aria-label="E2E viewport scale"
        className="size-1"
        value={viewportScale}
        onChange={(event) => setViewportScale(event.currentTarget.value)}
      />
      <button
        type="button"
        aria-label="Focus E2E viewport scale"
        className="size-1 border-0 p-0"
        onClick={() => viewportScaleRef.current?.focus()}
      />
      <button
        type="button"
        aria-label="Apply E2E viewport"
        className="size-1 border-0 p-0"
        onClick={applyViewport}
      />
      <input
        ref={clipboardTextRef}
        type="text"
        aria-label="E2E pending clipboard text"
        className="size-1"
        value={clipboardText}
        onChange={(event) => setClipboardText(event.currentTarget.value)}
      />
      <button
        type="button"
        aria-label="Focus E2E pending clipboard text"
        className="size-1 border-0 p-0"
        onClick={() => clipboardTextRef.current?.focus()}
      />
      <button
        type="button"
        aria-label="Apply E2E pending clipboard precondition"
        className="size-1 border-0 p-0"
        onClick={() => {
          setPendingE2EClipboardPrecondition({
            kind: "plain-text",
            text: clipboardText,
          });
        }}
      />
      <button
        type="button"
        aria-label="Clear E2E pending clipboard precondition"
        className="size-1 border-0 p-0"
        onClick={clearPendingE2EClipboardPrecondition}
      />
    </div>
  );
}
