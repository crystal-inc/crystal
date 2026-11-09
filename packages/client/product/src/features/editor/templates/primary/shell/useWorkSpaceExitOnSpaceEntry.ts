import { useLayoutEffect, useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';

type PanelKind = 'chat' | 'tokens';

interface PanelExit {
  readonly kind: PanelKind;
  readonly origin: DOMRect;
  readonly preview: HTMLElement;
  readonly fallbackTarget?: DOMRect;
}

function captureExit(
  panel: HTMLElement,
  kind: PanelKind,
  tokensTrigger: HTMLElement | null,
): PanelExit | null {
  if (
    typeof panel.animate !== 'function' ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  )
    return null;
  const origin = panel.getBoundingClientRect();
  if (!origin.width || !origin.height) return null;

  const preview = panel.cloneNode(true) as HTMLElement;
  preview.setAttribute('data-browser-animated-overlay', '');
  preview.inert = true;
  preview.setAttribute('aria-hidden', 'true');
  preview
    .querySelectorAll('[id]')
    .forEach((node) => node.removeAttribute('id'));
  Object.assign(preview.style, {
    position: 'fixed',
    top: `${origin.top}px`,
    left: `${origin.left}px`,
    width: `${origin.width}px`,
    height: `${origin.height}px`,
    zIndex: '60',
    pointerEvents: 'none',
    overflow: 'hidden',
    background: 'var(--app-shell-bg)',
    boxShadow: 'var(--app-contour-shadow)',
    transformOrigin: 'top left',
  });
  const fallbackTarget =
    kind === 'tokens' ? tokensTrigger?.getBoundingClientRect() : undefined;
  return { kind, origin, preview, fallbackTarget };
}

function playExit(
  { origin, preview, fallbackTarget }: PanelExit,
  trigger: HTMLElement | null,
) {
  const target =
    trigger && getComputedStyle(trigger).visibility !== 'hidden'
      ? trigger.getBoundingClientRect()
      : fallbackTarget;
  if (!target?.width || !target.height) return;

  document.body.append(preview);
  const animation = preview.animate(
    [
      { transform: 'none', opacity: 1, borderRadius: '0px' },
      { opacity: 1, offset: 0.9 },
      {
        transform: `translate(${target.left - origin.left}px, ${target.top - origin.top}px) scale(${target.width / origin.width}, ${target.height / origin.height})`,
        opacity: 0,
        borderRadius: '18px',
      },
    ],
    { duration: 100, easing: 'cubic-bezier(0.42, 0, 0.3, 1)' },
  );
  const remove = () => preview.remove();
  void animation.finished.then(remove, remove);
  return () => {
    animation.cancel();
    remove();
  };
}

/** A Space entry closes the real panel immediately and animates its visual copy. */
export function useWorkSpaceExitOnSpaceEntry(
  spaceAnchor: string | null,
  open: boolean,
  close: () => void,
  tokensAvailable: boolean,
) {
  const [presentation, setPresentation] = useState({
    spaceAnchor,
    tokensAvailable,
    outgoingTokensAvailable: null as boolean | null,
    closingForSpace: false,
  });
  if (presentation.spaceAnchor !== spaceAnchor) {
    setPresentation({
      spaceAnchor,
      tokensAvailable,
      outgoingTokensAvailable:
        spaceAnchor !== null && open ? presentation.tokensAvailable : null,
      closingForSpace: spaceAnchor !== null && open,
    });
  } else if (
    presentation.tokensAvailable !== tokensAvailable ||
    (!open && presentation.outgoingTokensAvailable !== null) ||
    (open &&
      presentation.outgoingTokensAvailable === null &&
      presentation.closingForSpace)
  ) {
    setPresentation({
      ...presentation,
      tokensAvailable,
      outgoingTokensAvailable: open
        ? presentation.outgoingTokensAvailable
        : null,
      closingForSpace:
        open && presentation.outgoingTokensAvailable === null
          ? false
          : presentation.closingForSpace,
    });
  }
  const entering = presentation.outgoingTokensAvailable !== null;
  const panel = useRef<HTMLDivElement>(null);
  const chatTrigger = useRef<HTMLButtonElement>(null);
  const tokensTrigger = useRef<HTMLButtonElement>(null);
  const pending = useRef<PanelExit | null>(null);
  const cancel = useRef<(() => void) | undefined>(undefined);

  useLayoutEffect(() => {
    if (entering && open) {
      cancel.current?.();
      const element = panel.current;
      if (element)
        pending.current = captureExit(
          element,
          element.dataset.workspacePanel === 'tokens' ? 'tokens' : 'chat',
          tokensTrigger.current,
        );
      close();
      return;
    }
    if (open) cancel.current?.();
    if (!open && pending.current) {
      const exit = pending.current;
      pending.current = null;
      const target =
        exit.kind === 'chat' ? chatTrigger.current : tokensTrigger.current;
      cancel.current = playExit(exit, target);
    }
  }, [close, entering, open]);

  useMountEffect(() => () => cancel.current?.());

  return {
    entering,
    closingForSpace: presentation.closingForSpace,
    tokensAvailable: presentation.outgoingTokensAvailable ?? tokensAvailable,
    panel,
    chatTrigger,
    tokensTrigger,
  };
}
