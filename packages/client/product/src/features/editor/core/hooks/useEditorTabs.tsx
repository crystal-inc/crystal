import { getClientHost } from '@/platform';
import { createCodeProjectPreviews } from '../code-projects/codeProjectPreviews';
import { useMountEffect } from '@repo/shared/react';
import {
  createContext,
  use,
  useState,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { createEditorTabs } from '../editor-tabs/editorTabs';
import { createCommandKeyHints } from '../editor-tabs/commandKeyHints';
import { createEditorTabsStorage } from '../storage/editorTabsStorage';

interface EditorTabsValue {
  ownerId: string;
  previews: ReturnType<typeof createCodeProjectPreviews>;
  commandHints: ReturnType<typeof createCommandKeyHints>;
  controller: ReturnType<typeof createEditorTabs>;
}
const Context = createContext<EditorTabsValue | null>(null);
export function EditorTabsProvider({
  ownerId,
  children,
}: {
  ownerId: string;
  children: ReactNode;
}) {
  const [controller] = useState(() => {
    const storage = createEditorTabsStorage(ownerId);
    return createEditorTabs(storage.read(), storage.write);
  });
  const [commandHints] = useState(createCommandKeyHints);
  const [previews] = useState(() =>
    createCodeProjectPreviews(
      getClientHost().localAi?.codeProject?.bind(getClientHost().localAi),
    ),
  );
  const generation = useRef(0);
  useMountEffect(() => {
    const current = ++generation.current;
    return () => {
      queueMicrotask(() => {
        if (generation.current === current) previews.dispose();
      });
    };
  });
  useMountEffect(() => controller.attach());
  useMountEffect(() => commandHints.attach());
  return (
    <Context
      value={{
        ownerId,
        previews,
        controller,
        commandHints,
      }}
    >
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
