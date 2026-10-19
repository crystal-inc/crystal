import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';
/** Shared Tokens authoring belongs to the fixed Main canvas; Side fields can bind existing tokens. */
export function useCanAuthorTokens() {
  const canvas = useOptionalCanvasSession();
  return canvas === null || canvas.main;
}
