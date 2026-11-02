import { useCallback, useRef } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { rgbaToHex8 } from '@repo/paint';
import { useTokenEditor } from '@/features/tokens/panel/editor/useTokenEditor';
import { subscribeCurrentDoc } from '../engine/currentDoc';
import { useActivePageStore } from '../stores/activePage';
import { useSceneStore } from '../stores/scene';
import { useSelectionStore } from '../stores/selection';
import type { SampledTokenRequest } from '../eyedropper/sampledTokenWorkflow';

export function useSampledTokenEditor() {
  const editor = useTokenEditor();
  const requestRef = useRef<SampledTokenRequest | null>(null);
  const { close, openCreate } = editor;
  useMountEffect(() => {
    const invalidate = () => {
      if (!requestRef.current || requestRef.current.isCurrent()) return;
      requestRef.current = null;
      void close();
    };
    const releases = [
      subscribeCurrentDoc(invalidate),
      useActivePageStore.subscribe(invalidate),
      useSceneStore.subscribe(invalidate),
      useSelectionStore.subscribe(invalidate),
    ];
    return () => {
      requestRef.current = null;
      for (const release of releases) release();
    };
  });
  const createFromSample = useCallback(
    (request: SampledTokenRequest) => {
      if (!request.isCurrent()) return;
      requestRef.current = request;
      void openCreate({
        type: 'color',
        trigger: null,
        prefix: null,
        anchor: request.sample
          ? new DOMRect(request.sample.clientX, request.sample.clientY, 1, 1)
          : null,
        value: { type: 'color', source: rgbaToHex8(request.color) },
        onCreated: (token) => {
          if (requestRef.current === request && request.isCurrent())
            request.onCreated(token);
          requestRef.current = null;
        },
      }).then(() => {
        if (!request.isCurrent()) {
          requestRef.current = null;
          void close();
        }
      });
    },
    [openCreate, close],
  );
  const closeSampledEditor = useCallback(() => {
    requestRef.current = null;
    return close();
  }, [close]);
  return { editor: { ...editor, close: closeSampledEditor }, createFromSample };
}
