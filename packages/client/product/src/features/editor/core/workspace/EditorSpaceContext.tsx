import {
  createContext,
  use,
  useCallback,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useMountEffect } from '@repo/shared/react';
import type {
  createEditorSpace,
  EditorContentAdapter,
} from '../editor-space/editorSpace';

export interface EditorPaneContent {
  readonly adapter: EditorContentAdapter;
  readonly render: ReactNode;
  /** End this view's lifetime. Its content adapter borrows canonical data. */
  close(): void;
}
export interface WorkArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
const EMPTY_AREA: WorkArea = { x: 0, y: 0, width: 0, height: 0 };
function useOwnedEditorSpace(
  space: ReturnType<typeof createEditorSpace>,
  main: EditorContentAdapter,
) {
  const [side, setSide] = useState<EditorPaneContent | null>(null);
  const sideOwner = useRef<EditorPaneContent | null>(null);
  const [workArea, setWorkArea] = useState(EMPTY_AREA);
  const close = () => {
    sideOwner.current?.close();
    sideOwner.current = null;
    space.focus(main.descriptor.viewId);
    setSide(null);
  };
  const open = (content: EditorPaneContent) => {
    sideOwner.current?.close();
    sideOwner.current = content;
    setSide(content);
  };
  const publishWorkArea = useCallback(
    (area: WorkArea) =>
      setWorkArea((previous) =>
        previous.x === area.x &&
        previous.y === area.y &&
        previous.width === area.width &&
        previous.height === area.height
          ? previous
          : area,
      ),
    [],
  );
  useMountEffect(() => () => {
    sideOwner.current?.close();
    sideOwner.current = null;
  });
  return {
    side,
    open,
    close,
    focus: space.focus,
    space,
    workArea,
    publishWorkArea,
  };
}
const Context = createContext<ReturnType<typeof useOwnedEditorSpace> | null>(
  null,
);
export function EditorSpaceProvider({
  space,
  main,
  children,
}: {
  space: ReturnType<typeof createEditorSpace>;
  main: EditorContentAdapter;
  children: ReactNode;
}) {
  const value = useOwnedEditorSpace(space, main);
  return <Context value={value}>{children}</Context>;
}
export function useEditorSpace() {
  return use(Context);
}
