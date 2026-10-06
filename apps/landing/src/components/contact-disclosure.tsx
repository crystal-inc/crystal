'use client';

import type { ReactNode } from 'react';

function connectDismissal(details: HTMLDetailsElement | null) {
  if (!details) return;
  const document = details.ownerDocument;
  const onPointerDown = (event: PointerEvent) => {
    if (
      details.open &&
      event.target instanceof Node &&
      !details.contains(event.target)
    ) {
      details.open = false;
    }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (details.open && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      details.open = false;
      details.querySelector('summary')?.focus();
    }
  };
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('keydown', onKeyDown, true);
  return () => {
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
  };
}

export function ContactDisclosure({ children }: { children: ReactNode }) {
  return (
    <details className='hero-contact' ref={connectDismissal}>
      {children}
    </details>
  );
}
