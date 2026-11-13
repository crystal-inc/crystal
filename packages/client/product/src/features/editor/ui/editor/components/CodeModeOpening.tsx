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
  id,
  browser = content === 'app',
  onClose,
  designRect,
  hidden,
  space = false,
  previewSession,
  children,
}: {
  content?: CodeModeScreen;
  id?: string;
  browser?: boolean;
  onClose?(): void;
  designRect: PipRect;
  hidden: boolean;
  space?: boolean;
  previewSession?: CanvasSession;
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
  const inputSession = !browser && content === 'app' ? previewSession : session;
  const code = mode === 'code' && owner !== null;
  const floating = code && mainScreen !== content;
  const closed = code && owner.isOpeningHidden(content);
  const rect = code && opening ? opening : designRect;
  const switching = code && isSwitching;
  const sliding = floating && isSliding;
  const previewLabel = !browser
    ? space
      ? 'Space preview'
      : 'Canvas preview'
    : 'App preview';
  const mainLabel = !browser
    ? space
      ? 'Main Space'
      : 'Main canvas pane'
    : 'App pane';
  const navigationRef = useRef<ReturnType<typeof connectPipNavigation> | null>(
    null,
  );
  return (
    <PictureInPictureFrame
      id={id}
      role='region'
      aria-label={floating ? previewLabel : mainLabel}
      data-canvas-opening={!browser ? '' : undefined}
      data-canvas-pip={floating && !browser ? '' : undefined}
      data-app-pip={floating && browser ? '' : undefined}
      application={bounds?.application}
      rect={rect}
      floating={floating}
      locked={switching}
      hidden={closed || (hidden && !code)}
      tucked={floating && !closed ? tucked : null}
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
      onClose={onClose}
    >
      {children(floating, rect, closed || (floating && !!tucked && !sliding))}
      {floating && inputSession ? (
        <OpeningInput
          session={inputSession}
          owner={owner}
          content={browser ? 'app' : 'canvas'}
          screen={content}
          space={space}
          switching={switching}
          navigationRef={navigationRef}
        />
      ) : null}
    </PictureInPictureFrame>
  );
}

function OpeningInput({
  session,
  owner,
  content,
  screen,
  space,
  switching,
  navigationRef,
}: {
  session: CanvasSession;
  owner: CodeModePresentation;
  content: CodeModeScreen;
  screen: CodeModeScreen;
  space: boolean;
  switching: boolean;
  navigationRef: RefObject<ReturnType<typeof connectPipNavigation> | null>;
}) {
  const input = useCallback(
    (element: HTMLButtonElement | null) => {
      if (!element) return;
      const connection = connectPipNavigation(
        element,
        session.binding.state.viewport,
        undefined,
        {
          pan: content === 'canvas' && !space && !switching,
          transform:
            content === 'canvas' && !space
              ? () => owner.getCanvasTransform(screen)
              : undefined,
        },
      );
      navigationRef.current = connection;
      return () => {
        if (navigationRef.current === connection) navigationRef.current = null;
        connection.dispose();
      };
    },
    [session, owner, content, screen, space, switching, navigationRef],
  );
  return (
    <button
      ref={input}
      type='button'
      aria-label={
        content === 'app' ? 'Show app' : space ? 'Show Space' : 'Show canvas'
      }
      className='absolute inset-0 h-full w-full cursor-default touch-none border-0 bg-transparent p-0 outline-none focus-visible:ring-1 focus-visible:ring-primary'
      onClick={(event) => {
        if (navigationRef.current?.canActivateClick(event)) owner.swapScreens();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.repeat) event.preventDefault();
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
