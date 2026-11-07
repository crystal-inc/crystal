import {
  useCallback,
  useRef,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react';
import { PictureInPictureFrame } from '@/shared/picture-in-picture/PictureInPictureFrame';
import type { PipRect } from '@/shared/picture-in-picture/pipGeometry';
import {
  useCodeModeOwner,
  useCodeModeMainScreen,
  useCodeModeBounds,
  useEditorMode,
} from '@/features/editor/core/code-mode/CodeModeContext';
import { connectPipNavigation } from '@/features/editor/core/code-mode/pipNavigation';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { canvasPreviewInput } from '@/features/editor/core/code-mode/canvasPreviewInput';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import type {
  CodeModePresentation,
  CodeModeScreen,
} from '@/features/editor/core/code-mode/codeModePresentation';

const noSubscribe = () => () => {};
const noRect = () => null;
const noTransition = () => false;

/** Stable openings exchange placement, retaining their canvas and browser owners. */
export function CodeModeOpening({
  content = 'canvas',
  designRect,
  hidden,
  controls,
  space = false,
  children,
}: {
  content?: CodeModeScreen;
  designRect: PipRect;
  hidden: boolean;
  controls?: ReactNode;
  space?: boolean;
  children(floating: boolean, rect: PipRect, concealed: boolean): ReactNode;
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
  const tucked = useSyncExternalStore(
    owner?.subscribe ?? noSubscribe,
    owner?.getTucked ?? noRect,
  );
  const bounds = useCodeModeBounds();
  const isSwitching = useSyncExternalStore(
    owner?.subscribe ?? noSubscribe,
    owner?.isSwitching ?? noTransition,
  );
  const isSliding = useSyncExternalStore(
    owner?.subscribe ?? noSubscribe,
    owner?.isPipSliding ?? noTransition,
  );
  const session = useOptionalCanvasSession();
  const code = mode === 'code' && owner !== null;
  const floating = code && mainScreen !== content;
  const rect = code && opening ? opening : designRect;
  const switching = code && isSwitching;
  const sliding = floating && isSliding;
  const previewLabel =
    content === 'canvas'
      ? space
        ? 'Space preview'
        : 'Canvas preview'
      : 'App preview';
  const mainLabel =
    content === 'canvas'
      ? space
        ? 'Main Space'
        : 'Main canvas pane'
      : 'App pane';
  const navigationRef = useRef<ReturnType<typeof connectPipNavigation> | null>(
    null,
  );
  return (
    <PictureInPictureFrame
      role='region'
      aria-label={floating ? previewLabel : mainLabel}
      data-canvas-opening={content === 'canvas' ? '' : undefined}
      data-canvas-pip={floating && content === 'canvas' ? '' : undefined}
      data-app-pip={floating && content === 'app' ? '' : undefined}
      application={bounds?.application}
      rect={rect}
      floating={floating}
      locked={switching}
      hidden={hidden && !code}
      tucked={floating ? tucked : null}
      sliding={sliding}
      style={{ cursor: code ? 'default' : undefined }}
      onDragStart={(event) => {
        if (navigationRef.current?.canMoveWindow(event) === false) return false;
        navigationRef.current?.startWindowDrag(rect);
      }}
      onMove={(position) => {
        navigationRef.current?.moveWindowDrag(position);
        owner?.move(position);
      }}
      onResize={(size, position) => owner?.resize(size, position)}
      onPark={() => owner?.park()}
      onMoveHandle={(centerY, pull) => owner?.movePipHandle(centerY, pull)}
      onDropHandle={() => owner?.dropPipHandle()}
      onReveal={() => owner?.revealPip()}
    >
      {children(floating, rect, floating && !!tucked && !sliding)}
      {code && session && (floating || (content === 'canvas' && !space)) ? (
        <OpeningInput
          session={session}
          owner={owner}
          content={content}
          floating={floating}
          space={space}
          switching={switching}
          navigationRef={navigationRef}
        />
      ) : null}
      {code && content === 'canvas' && controls && !floating && !switching ? (
        <div
          className={`pointer-events-auto absolute right-3 z-10 ${space ? 'top-12' : 'top-3'}`}
        >
          {controls}
        </div>
      ) : null}
    </PictureInPictureFrame>
  );
}

function OpeningInput({
  session,
  owner,
  content,
  floating,
  space,
  switching,
  navigationRef,
}: {
  session: CanvasSession;
  owner: CodeModePresentation;
  content: CodeModeScreen;
  floating: boolean;
  space: boolean;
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
          pan: content === 'canvas' && !space && !switching,
          transform:
            content === 'canvas' && !space
              ? owner.getCanvasTransform
              : undefined,
        },
      );
      navigationRef.current = connection;
      return () => {
        if (navigationRef.current === connection) navigationRef.current = null;
        connection.dispose();
      };
    },
    [session, owner, content, floating, space, switching, navigationRef],
  );
  return (
    <button
      ref={input}
      type='button'
      aria-label={
        floating
          ? content === 'canvas'
            ? space
              ? 'Show Space'
              : 'Show canvas'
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
