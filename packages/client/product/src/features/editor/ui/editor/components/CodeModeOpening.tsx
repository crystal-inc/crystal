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
  useCodeModeMainScreen,
  useEditorMode,
} from '@/features/editor/core/code-mode/CodeModeContext';
import { connectPipNavigation } from '@/features/editor/core/code-mode/pipNavigation';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { canvasPreviewInput } from '@/features/editor/core/code-mode/canvasPreviewInput';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import type { PipRect } from '@/features/editor/core/code-mode/codeModeGeometry';
import type {
  CodeModePresentation,
  CodeModeScreen,
} from '@/features/editor/core/code-mode/codeModePresentation';

const noSubscribe = () => () => {};
const noRect = () => null;

/** Stable openings exchange placement, retaining their canvas and browser owners. */
export function CodeModeOpening({
  content = 'canvas',
  designRect,
  hidden,
  controls,
  children,
}: {
  content?: CodeModeScreen;
  designRect: PipRect;
  hidden: boolean;
  controls?: ReactNode;
  children(floating: boolean, rect: PipRect): ReactNode;
}) {
  const owner = useCodeModeOwner();
  const mode = useEditorMode();
  const mainScreen = useCodeModeMainScreen();
  const getOpening = useCallback(
    () => owner?.getOpeningRect(content) ?? noRect(),
    [owner, content],
  );
  const opening = useSyncExternalStore(
    owner?.subscribe ?? noSubscribe,
    getOpening,
  );
  const session = useOptionalCanvasSession();
  const code = mode === 'code' && owner !== null;
  const floating = code && mainScreen !== content;
  const rect = code && opening ? opening : designRect;
  const switching = code && owner.isSwitching();
  const previewLabel = content === 'canvas' ? 'Canvas preview' : 'App preview';
  const mainLabel = content === 'canvas' ? 'Main canvas pane' : 'App pane';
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
    zIndex: floating ? 60 : 0,
    borderRadius: floating ? 12 : undefined,
    boxShadow: floating ? 'var(--app-surface-shadow)' : undefined,
  };
  return (
    <Rnd
      role='region'
      aria-label={floating ? previewLabel : mainLabel}
      aria-hidden={(hidden && !code) || undefined}
      inert={hidden && !code}
      data-canvas-opening={content === 'canvas' ? '' : undefined}
      data-canvas-pip={floating && content === 'canvas' ? '' : undefined}
      data-app-pip={floating && content === 'app' ? '' : undefined}
      position={{ x: rect.x - origin.x, y: rect.y - origin.y }}
      size={{ width: rect.width, height: rect.height }}
      bounds='parent'
      disableDragging={!floating || switching}
      enableResizing={floating && !switching ? { bottomRight: true } : false}
      lockAspectRatio={floating ? 1.5 : false}
      minWidth={
        floating ? Math.min(180, Math.max(0, (bounds?.width ?? 204) - 24)) : 0
      }
      minHeight={0}
      style={style}
      onDragStart={(event) => {
        if (navigationRef.current?.canMoveWindow(event) === false) return false;
        // Rnd offsets onDrag coordinates, but passes raw coordinates onDragStart.
        navigationRef.current?.startWindowDrag({
          x: rect.x - origin.x,
          y: rect.y - origin.y,
        });
      }}
      onDrag={(_event, position) => {
        navigationRef.current?.moveWindowDrag(position);
        owner?.move({ x: position.x + origin.x, y: position.y + origin.y });
      }}
      onDragStop={() => owner?.park()}
      onResize={(_event, _direction, element, _delta, position) =>
        owner?.resize(
          { width: element.offsetWidth, height: element.offsetHeight },
          { x: position.x + origin.x, y: position.y + origin.y },
        )
      }
      onResizeStop={() => owner?.park()}
    >
      {children(floating, rect)}
      {code && session && (floating || content === 'canvas') ? (
        <OpeningInput
          session={session}
          owner={owner}
          content={content}
          floating={floating}
          switching={switching}
          navigationRef={navigationRef}
        />
      ) : null}
      {code && content === 'canvas' && !floating && !switching ? (
        <div className='pointer-events-auto absolute right-3 top-3 z-10'>
          {controls}
        </div>
      ) : null}
    </Rnd>
  );
}

function OpeningInput({
  session,
  owner,
  content,
  floating,
  switching,
  navigationRef,
}: {
  session: CanvasSession;
  owner: CodeModePresentation;
  content: CodeModeScreen;
  floating: boolean;
  switching: boolean;
  navigationRef: RefObject<ReturnType<typeof connectPipNavigation> | null>;
}) {
  const input = useCallback(
    (element: HTMLButtonElement | null) => {
      if (!element) return;
      const selection =
        floating || switching ? undefined : canvasPreviewInput(session);
      const connection = connectPipNavigation(
        element,
        session.binding.state.viewport,
        selection,
        {
          pan: content === 'canvas' && !switching,
          transform:
            content === 'canvas' ? owner.getCanvasTransform : undefined,
        },
      );
      navigationRef.current = connection;
      return () => {
        if (navigationRef.current === connection) navigationRef.current = null;
        connection.dispose();
      };
    },
    [session, owner, content, floating, switching, navigationRef],
  );
  return (
    <button
      ref={input}
      type='button'
      aria-label={
        floating
          ? content === 'canvas'
            ? 'Show canvas'
            : 'Show app'
          : 'Canvas: click to select, Space-drag to pan'
      }
      title={
        floating ? 'Click: switch · Drag: move' : 'Click: select · Space: pan'
      }
      className='absolute inset-0 h-full w-full cursor-default touch-none border-0 bg-transparent p-0 outline-none focus-visible:ring-1 focus-visible:ring-primary'
      onClick={(event) => {
        if (floating && navigationRef.current?.canActivateClick(event))
          owner.swapScreens();
      }}
      onKeyDown={(event) => {
        if (floating && event.key === 'Enter' && event.repeat)
          event.preventDefault();
      }}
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
