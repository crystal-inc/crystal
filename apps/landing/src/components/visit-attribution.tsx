'use client';

import { createContext, use, useState, type ReactNode } from 'react';
import { browserOptsOut } from '../lib/analytics';
import { isCountedPath } from '../lib/page-view-event';
import {
  readVisitAttribution,
  type VisitAttribution,
} from '../lib/visit-attribution';

const VisitContext = createContext<VisitAttribution>({});

/** The entry campaign belongs to the document, even after the URL changes. */
export function VisitAttributionProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [entry] = useState(() =>
    typeof window === 'undefined' ||
    browserOptsOut() ||
    !isCountedPath(window.location.pathname)
      ? {}
      : readVisitAttribution(window.location, document.referrer),
  );
  return <VisitContext value={entry}>{children}</VisitContext>;
}

export function useVisitAttribution() {
  return use(VisitContext);
}
