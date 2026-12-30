import type { ReactNode } from 'react';
import type { EditorScreenProps } from '@/composition';
import { createAcquisitionContext } from '@/shared/acquisition/createAcquisitionContext';

import { loadEditor } from './loadEditor';
export { requestEditor, warmEditorAfterPaint } from './loadEditor';

const layout =
  createAcquisitionContext<
    Awaited<ReturnType<typeof loadEditor>>['PrimaryLayout']
  >('EditorLayout');

async function acquireLayout() {
  const { PrimaryLayout } = await loadEditor();
  // ESM owns the loaded code. The provider owns only this route's publication.
  return { value: PrimaryLayout, release() {} };
}

/**
 * Start code and document acquisition together. Preloading an ESM file alone
 * does not resolve React.lazy. Its first render can still commit a Suspense
 * fallback and delay the editor's initial layout effects by a retry interval.
 */
export function EditorLayoutProvider({ children }: { children: ReactNode }) {
  return <layout.Provider acquire={acquireLayout}>{children}</layout.Provider>;
}

export function PreparedEditor({
  pending,
  ...props
}: EditorScreenProps & { pending: ReactNode }) {
  const state = layout.useState();
  if (state?.status === 'error') throw state.error;
  if (state?.status !== 'ready') return <>{pending}</>;
  const Screen = state.value;
  return <Screen {...props} />;
}
