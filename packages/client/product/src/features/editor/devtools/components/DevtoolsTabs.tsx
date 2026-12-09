import { useRef, type KeyboardEvent } from 'react';
import type { EditorDevtoolsTab } from '../useEditorDevtools';

const TABS: readonly EditorDevtoolsTab[] = [
  'performance',
  'logs',
  'autocomplete',
  'animations',
  'onboarding',
  'tour',
];

const TAB_LABELS: Record<EditorDevtoolsTab, string> = {
  performance: 'Performance',
  logs: 'Logs',
  autocomplete: 'Autocomplete',
  animations: 'Animations',
  onboarding: 'Onboarding',
  tour: 'Tour',
};

export const editorDevtoolsTabId = (tab: EditorDevtoolsTab) =>
  `editor-devtools-tab-${tab}`;

export const editorDevtoolsPanelId = (tab: EditorDevtoolsTab) =>
  `editor-devtools-panel-${tab}`;

interface DevtoolsTabsProps {
  activeTab: EditorDevtoolsTab;
  selectTab: (tab: EditorDevtoolsTab) => void;
}

export function DevtoolsTabs({ activeTab, selectTab }: DevtoolsTabsProps) {
  const tabRefs = useRef(
    new Map<EditorDevtoolsTab, HTMLButtonElement | null>(),
  );

  const focusTab = (tab: EditorDevtoolsTab): void => {
    selectTab(tab);
    tabRefs.current.get(tab)?.focus();
  };

  const onKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    tab: EditorDevtoolsTab,
  ): void => {
    const currentIndex = TABS.indexOf(tab);
    let nextTab: EditorDevtoolsTab | null = null;

    switch (event.key) {
      case 'ArrowLeft':
        nextTab = TABS[(currentIndex - 1 + TABS.length) % TABS.length]!;
        break;
      case 'ArrowRight':
        nextTab = TABS[(currentIndex + 1) % TABS.length]!;
        break;
      case 'Home':
        nextTab = TABS[0]!;
        break;
      case 'End':
        nextTab = TABS[TABS.length - 1]!;
        break;
    }

    if (nextTab) {
      event.preventDefault();
      focusTab(nextTab);
    }
  };

  return (
    <div
      role='tablist'
      aria-label='Editor devtools panels'
      className='flex shrink-0 flex-wrap border-b border-border px-2'
    >
      {TABS.map((tab) => (
        <button
          key={tab}
          ref={(element) => {
            tabRefs.current.set(tab, element);
          }}
          type='button'
          role='tab'
          id={editorDevtoolsTabId(tab)}
          aria-controls={editorDevtoolsPanelId(tab)}
          aria-selected={activeTab === tab}
          tabIndex={activeTab === tab ? 0 : -1}
          onClick={() => selectTab(tab)}
          onKeyDown={(event) => onKeyDown(event, tab)}
          className='shrink-0 whitespace-nowrap border-b-2 border-transparent px-2 py-1.5 text-foreground-muted aria-selected:border-foreground aria-selected:text-foreground'
        >
          {TAB_LABELS[tab]}
        </button>
      ))}
    </div>
  );
}
