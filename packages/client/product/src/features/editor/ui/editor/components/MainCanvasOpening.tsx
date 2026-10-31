import {
  useCallback,
  useRef,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { Rnd } from 'react-rnd';
import {
  useCodeModeOwner,
  useEditorMode,
} from '@/features/editor/core/code-mode/CodeModeContext';
import { connectPipNavigation } from '@/features/editor/core/code-mode/pipNavigation';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { canvasPreviewInput } from '@/features/editor/core/code-mode/canvasPreviewInput';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import type { PipRect } from '@/features/editor/core/code-mode/codeModeGeometry';

const noSubscribe = () => () => {};
const noRect = () => null;

/** One stable opening through both modes. Its child renderer never remounts or changes backing size. */
export function MainCanvasOpening({
  designRect,
  hidden,
  children,
}: {
  designRect: PipRect;
  hidden: boolean;
  children(code: boolean, rect: PipRect): ReactNode;
}) {
  const owner = useCodeModeOwner();
  const mode = useEditorMode();
  const floating = useSyncExternalStore(
    owner?.subscribe ?? noSubscribe,
    owner?.getRect ?? noRect,
  );
  const session = useOptionalCanvasSession();
  const code = mode === 'code' && owner !== null;
  const rect = code && floating ? floating : designRect;
  const bounds = owner?.getBounds().application;
  const origin = { x: bounds?.x ?? 0, y: bounds?.y ?? 0 };
  const navigationRef = useRef<ReturnType<typeof connectPipNavigation> | null>(
    null,
  );
  const style: CSSProperties = {
    visibility: hidden && !code ? 'hidden' : undefined,
    pointerEvents: 'auto',
    cursor: code ? 'default' : undefined,
    overflow: 'clip',
    zIndex: code ? 60 : 0,
    borderRadius: code ? 12 : undefined,
    boxShadow: code ? 'var(--app-surface-shadow)' : undefined,
  };
  return (
    <Rnd
      role='region'
      aria-label={code ? 'Canvas preview' : 'Main canvas pane'}
      aria-hidden={(hidden && !code) || undefined}
      inert={hidden && !code}
      data-canvas-opening=''
      data-canvas-pip={code ? '' : undefined}
      position={{ x: rect.x - origin.x, y: rect.y - origin.y }}
      size={{ width: rect.width, height: rect.height }}
      bounds='parent'
      disableDragging={!code}
      enableResizing={code ? { bottomRight: true } : false}
      lockAspectRatio={code ? 1.5 : false}
      minWidth={
        code ? Math.min(180, Math.max(0, (bounds?.width ?? 204) - 24)) : 0
      }
      minHeight={0}
      style={style}
      onDragStart={(event) =>
        navigationRef.current?.canMoveWindow(event) === false
          ? false
          : undefined
      }
      onDrag={(_event, position) =>
        owner?.move({ x: position.x + origin.x, y: position.y + origin.y })
      }
      onDragStop={() => owner?.park()}
      onResize={(_event, _direction, element, _delta, position) =>
        owner?.resize(
          { width: element.offsetWidth, height: element.offsetHeight },
          { x: position.x + origin.x, y: position.y + origin.y },
        )
      }
      onResizeStop={() => owner?.park()}
    >
      {children(code, rect)}
      {code && session ? (
        <PipCanvasInput session={session} navigationRef={navigationRef} />
      ) : null}
    </Rnd>
  );
}

function PipCanvasInput({
  session,
  navigationRef,
}: {
  session: CanvasSession;
  navigationRef: RefObject<ReturnType<typeof connectPipNavigation> | null>;
}) {
  const input = useCallback(
    (element: HTMLButtonElement | null) => {
      if (!element) return;
      const connection = connectPipNavigation(
        element,
        session.binding.state.viewport,
        canvasPreviewInput(session),
      );
      navigationRef.current = connection;
      return () => {
        if (navigationRef.current === connection) navigationRef.current = null;
        connection.dispose();
      };
    },
    [session, navigationRef],
  );
  return (
    <button
      ref={input}
      type='button'
      aria-label='Canvas preview: drag to move, Space-drag to pan'
      title='Click: select · Drag: move · Space: pan'
      className='absolute inset-0 h-full w-full cursor-default touch-none border-0 bg-transparent p-0 outline-none focus-visible:ring-1 focus-visible:ring-primary'
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onContextMenu={(event) => event.preventDefault()}
    />
  );
}
