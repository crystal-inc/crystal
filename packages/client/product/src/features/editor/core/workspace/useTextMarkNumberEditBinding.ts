import { useCallback, useMemo, useRef } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { SceneGeometryProjection } from '@repo/renderer';
import type { BindingTarget } from '@repo/engine/tokens';
import type { NumberEditBinding } from '@/features/editor/ui/properties/inputs/NumberEditBinding';
import type { TextEditScope } from '@/features/editor/core/text/editScope';
import {
  applyMarkAtScope,
  StoredMarkLiveEditSession,
} from '@/features/editor/core/text/applyTextEdit';
import { useWorkspaceDoc } from './WorkspaceDocContext';
import { useWorkspaceSceneContext } from '../hooks/useWorkspaceSceneContext';
import { useCanvasRuntime } from '../hooks/useCanvasRuntime';
import { useCanvasPageStore, useCanvasPorts } from '../hooks/useCanvasState';
import { subscribeCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { getActiveTextEditingContext } from '@/features/text-editor/activeContext';
import {
  TextStyleLiveEditSession,
  type TextStyleLiveEditIntent,
  type TextStyleScope,
} from './projections/TextStyleLiveEditProjection';

interface TextMarkNumberEditOptions {
  readonly nodeIds: readonly string[];
  readonly scope: TextEditScope;
  readonly markName: string;
  readonly target: BindingTarget;
  readonly label: string;
  readonly tokenRef?: string | null;
}

type ActiveEdit =
  | {
      readonly kind: 'document';
      readonly key: string;
      readonly session: TextStyleLiveEditSession;
      readonly options: TextMarkNumberEditOptions;
    }
  | {
      readonly kind: 'cursor';
      readonly key: string;
      readonly session: StoredMarkLiveEditSession;
      readonly options: TextMarkNumberEditOptions;
    };

function editKey(
  options: TextMarkNumberEditOptions,
  pageId: string | null,
): string {
  const scope = options.scope;
  const scopeKey =
    scope.kind === 'whole'
      ? 'whole'
      : scope.kind === 'range'
        ? `range:${scope.nodeId}:${scope.from}:${scope.to}`
        : `cursor:${scope.nodeId}:${scope.pos}`;
  return `${pageId ?? 'none'}|${options.nodeIds.join(',')}|${scopeKey}|${options.markName}`;
}

function documentScope(
  scope: Exclude<TextEditScope, { kind: 'cursor' }>,
): TextStyleScope {
  return scope.kind === 'whole'
    ? { kind: 'whole' }
    : {
        kind: 'range',
        nodeId: scope.nodeId,
        range: { from: scope.from, to: scope.to },
      };
}

function intent(
  options: TextMarkNumberEditOptions,
  value: number,
): TextStyleLiveEditIntent {
  if (options.scope.kind === 'cursor')
    throw new Error(
      'Cursor text styles use stored marks, not scene projection',
    );
  return {
    nodeIds: options.nodeIds,
    scope: documentScope(options.scope),
    markName: options.markName,
    value,
    tokenRef: options.tokenRef ?? null,
    ...(options.nodeIds[0]
      ? {
          detachValueSource: {
            nodeId: options.nodeIds[0],
            target: options.target,
          },
        }
      : {}),
  };
}

/** Number-input adapter for semantic text-mark live editing. */
export function useTextMarkNumberEditBinding(
  options: TextMarkNumberEditOptions,
): NumberEditBinding {
  const doc = useWorkspaceDoc();
  const scene = useWorkspaceSceneContext();
  const runtime = useCanvasRuntime();
  const ports = useCanvasPorts();
  const activePageId = useCanvasPageStore((state) => state.activePageId);
  const activeRef = useRef<ActiveEdit | null>(null);

  const cancel = useCallback(() => {
    const active = activeRef.current;
    activeRef.current = null;
    active?.session.cancel();
  }, []);

  const begin = useCallback(() => {
    cancel();
    const current = options;
    const key = editKey(current, activePageId);
    if (current.scope.kind === 'cursor') {
      const context = getActiveTextEditingContext();
      if (
        context?.nodeId !== current.scope.nodeId ||
        scene?.graph.textBodyFragment(current.scope.nodeId) !== context.fragment
      )
        return;
      const session = new StoredMarkLiveEditSession();
      session.begin();
      activeRef.current = { kind: 'cursor', key, session, options: current };
      return;
    }
    if (current.scope.kind === 'range') {
      const context = getActiveTextEditingContext();
      if (
        context?.nodeId === current.scope.nodeId &&
        scene?.graph.textBodyFragment(current.scope.nodeId) === context.fragment
      )
        context.view.focus();
    }
    const localScene = runtime.getLocalScene();
    if (!doc || !activePageId || !localScene)
      throw new Error(
        'Text style live edit requires an active workspace scene',
      );
    const session = new TextStyleLiveEditSession({
      doc,
      pageId: activePageId,
      localScene,
      presence: runtime.session?.presence,
      ...(runtime.session
        ? {
            geometry: new SceneGeometryProjection({
              getTextLayoutMetrics:
                runtime.session.getTextLayoutMetricsProvider,
            }),
          }
        : {}),
      captureSelection: scene?.captureSelection,
      topLevel: true,
    });
    session.begin();
    activeRef.current = { kind: 'document', key, session, options: current };
  }, [activePageId, cancel, options, doc, runtime, scene]);

  const write = useCallback(
    (value: number) => {
      const current = options;
      const currentKey = editKey(current, activePageId);
      let active = activeRef.current;
      if (active && active.key !== currentKey) {
        cancel();
        active = null;
      }
      if (!active) {
        if (current.scope.kind === 'cursor') {
          void applyMarkAtScope(
            current.scope,
            current.nodeIds,
            current.markName,
            value,
            current.tokenRef,
            scene,
          );
          return;
        }
        begin();
        active = activeRef.current;
        if (!active || active.kind !== 'document') return;
        active.session.preview(intent(active.options, value));
        activeRef.current = null;
        void active.session
          .commit(active.options.label)
          .catch((error: unknown) => {
            console.error('[text-style-live-edit] commit failed', error);
          });
        return;
      }
      if (active.kind === 'cursor') {
        active.session.preview(
          active.options.markName,
          value,
          active.options.tokenRef ?? null,
        );
      } else {
        active.session.preview(intent(active.options, value));
      }
    },
    [activePageId, begin, cancel, options, scene],
  );

  const end = useCallback(() => {
    const active = activeRef.current;
    activeRef.current = null;
    if (!active) return;
    if (active.key !== editKey(options, activePageId)) {
      active.session.cancel();
      return;
    }
    if (active.kind === 'cursor') active.session.commit();
    else {
      void active.session
        .commit(active.options.label)
        .catch((error: unknown) => {
          console.error('[text-style-live-edit] commit failed', error);
        });
    }
  }, [activePageId, options]);

  useMountEffect(() => {
    const unsubscribeScene = runtime.session
      ? runtime.session.subscribeRenderer(cancel)
      : subscribeCurrentLocalScene(cancel);
    const unsubscribeInvalidation =
      runtime.session?.presence.subscribeLocalEditInvalidation?.(cancel);
    const unsubscribePage = ports.page.subscribe((state, previous) => {
      if (state.activePageId !== previous.activePageId) cancel();
    });
    return () => {
      unsubscribeScene();
      unsubscribeInvalidation?.();
      unsubscribePage();
      cancel();
    };
  });

  return useMemo(
    () => ({ begin, write, end, cancel }),
    [begin, write, end, cancel],
  );
}
