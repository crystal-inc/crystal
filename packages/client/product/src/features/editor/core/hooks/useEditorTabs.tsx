import { useMountEffect } from '@repo/shared/react';
import {
  createContext,
  use,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { createEditorTabs } from '../editor-tabs/editorTabs';
import { createCommandKeyHints } from '../editor-tabs/commandKeyHints';
import { createEditorTabsStorage } from '../storage/editorTabsStorage';
import type { EditorPaneContent } from '../workspace/EditorSpaceContext';
import type { StoredWorkspaceRef } from '@/features/workspace-runtime/storedWorkspaceRef';

interface EditorTabsValue {
  commandHints: ReturnType<typeof createCommandKeyHints>;
  controller: ReturnType<typeof createEditorTabs>;
  createCanvas: (
    workspaceId: string,
    pageId: string,
    title: string,
    reference?: StoredWorkspaceRef,
  ) => EditorPaneContent | null;
  createBrowser: (
    paneId: string,
    url?: string | null,
  ) => EditorPaneContent | null;
}
const Context = createContext<EditorTabsValue | null>(null);
export function EditorTabsProvider({
  ownerId,
  createBrowser,
  createCanvas,
  children,
}: {
  ownerId: string;
  createBrowser: EditorTabsValue['createBrowser'];
  createCanvas: EditorTabsValue['createCanvas'];
  children: ReactNode;
}) {
  const [controller] = useState(() => {
    const storage = createEditorTabsStorage(ownerId);
    return createEditorTabs(storage.read(), storage.write);
  });
  const [commandHints] = useState(createCommandKeyHints);
  useMountEffect(() => controller.attach());
  useMountEffect(() => commandHints.attach());
  return (
    <Context value={{ controller, createBrowser, createCanvas, commandHints }}>
      {children}
    </Context>
  );
}
export function useOptionalEditorTabsOwner() {
  return use(Context);
}
export function useEditorTabsOwner() {
  const owner = useOptionalEditorTabsOwner();
  if (!owner) throw new Error('EditorTabsProvider is required');
  return owner;
}
export function useEditorTabs() {
  const { controller } = useEditorTabsOwner();
  return {
    ...useSyncExternalStore(controller.subscribe, controller.getSnapshot),
    controller,
  };
}
