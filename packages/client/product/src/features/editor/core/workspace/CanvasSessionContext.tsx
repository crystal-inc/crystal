import { createContext, use, type ReactNode } from 'react';
import type { CanvasSession } from './canvasSession';

const CanvasSessionContext = createContext<CanvasSession | null>(null);

/** Reusable canvas composition; mounting a side canvas never installs editor-wide shortcuts. */
export function CanvasSessionProvider({
  value,
  children,
}: {
  value: CanvasSession;
  children: ReactNode;
}) {
  return <CanvasSessionContext value={value}>{children}</CanvasSessionContext>;
}

export function useCanvasSession(): CanvasSession {
  const session = use(CanvasSessionContext);
  if (!session) throw new Error('CanvasSessionProvider missing in the tree');
  return session;
}

export function useOptionalCanvasSession(): CanvasSession | null {
  return use(CanvasSessionContext);
}
