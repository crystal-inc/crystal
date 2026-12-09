import { useCallback, useRef, type CSSProperties } from 'react';
import type { ProfileRecordingHost } from '@/platform';
import { DevtoolsHeader } from './components/DevtoolsHeader';
import {
  DevtoolsTabs,
  editorDevtoolsPanelId,
  editorDevtoolsTabId,
} from './components/DevtoolsTabs';
import { AnimationsTab } from './tabs/animations/AnimationsTab';
import { useEditorDevtools, type EditorDevtoolsTab } from './useEditorDevtools';
import { PANEL_TOP, usePanelPosition } from './usePanelPosition';
import { PerformanceTab } from './tabs/performance/PerformanceTab';
import { usePerformanceTab } from './tabs/performance/usePerformanceTab';
import { LogsTab } from './tabs/logs/LogsTab';
import { useLogsTab } from './tabs/logs/useLogsTab';
import { AutocompleteTab } from './tabs/autocomplete/AutocompleteTab';
import { OnboardingTab } from './tabs/onboarding/OnboardingTab';
import { TourTab } from './tabs/tour/TourTab';

import type { WorkspaceCatalogService } from '@/composition';

interface EditorDevtoolsProps {
  workspaceCatalogService?: WorkspaceCatalogService;
  /** Test seam; product builds use the capability installed on ClientHost. */
  profileRecordingHost?: ProfileRecordingHost;
}

export function EditorDevtools({
  profileRecordingHost,
  workspaceCatalogService,
}: EditorDevtoolsProps = {}) {
  const logsVisibleRef = useRef(false);
  const isLogsVisible = useCallback(() => logsVisibleRef.current, []);
  const logs = useLogsTab(isLogsVisible);
  const { refreshActiveCount } = logs;
  const visibleTabRef = useRef<EditorDevtoolsTab | null>(null);
  const isPerformanceVisible = useCallback(
    () => visibleTabRef.current === 'performance',
    [],
  );
  const performance = usePerformanceTab(
    isPerformanceVisible,
    profileRecordingHost,
  );
  const { watchFrames } = performance;
  const onVisibleTabChange = useCallback(
    (tab: EditorDevtoolsTab | null) => {
      visibleTabRef.current = tab;
      watchFrames(tab !== null);
      logsVisibleRef.current = tab === 'logs';
      if (tab === 'logs') refreshActiveCount();
    },
    [refreshActiveCount, watchFrames],
  );
  const { open, activeTab, close, selectTab } =
    useEditorDevtools(onVisibleTabChange);
  const {
    pos,
    width,
    onHeaderPointerDown,
    onHeaderPointerMove,
    onHeaderPointerUp,
  } = usePanelPosition();

  if (!open) return null;

  const panelStyle: CSSProperties = {
    ...(pos ? { left: pos.x, top: pos.y } : { right: 8, top: PANEL_TOP }),
    width,
  };

  return (
    <div
      role='dialog'
      aria-label='Editor devtools'
      data-editor-devtools-marker='CRYSTAL_EDITOR_DEVTOOLS'
      style={panelStyle}
      className='fixed z-50 rounded-md border border-border bg-bg/95 font-mono text-section-label text-foreground shadow-lg backdrop-blur'
    >
      <DevtoolsHeader
        onClose={close}
        onPointerDown={onHeaderPointerDown}
        onPointerMove={onHeaderPointerMove}
        onPointerUp={onHeaderPointerUp}
      />
      <DevtoolsTabs activeTab={activeTab} selectTab={selectTab} />
      <div
        role='tabpanel'
        id={editorDevtoolsPanelId('performance')}
        aria-labelledby={editorDevtoolsTabId('performance')}
        hidden={activeTab !== 'performance'}
      >
        {activeTab === 'performance' ? (
          <PerformanceTab
            state={performance}
            workspaceCatalogService={workspaceCatalogService}
          />
        ) : null}
      </div>
      <div
        role='tabpanel'
        id={editorDevtoolsPanelId('logs')}
        aria-labelledby={editorDevtoolsTabId('logs')}
        hidden={activeTab !== 'logs'}
      >
        <LogsTab state={logs} />
      </div>
      <div
        role='tabpanel'
        id={editorDevtoolsPanelId('autocomplete')}
        aria-labelledby={editorDevtoolsTabId('autocomplete')}
        hidden={activeTab !== 'autocomplete'}
      >
        {activeTab === 'autocomplete' ? <AutocompleteTab /> : null}
      </div>
      <div
        role='tabpanel'
        id={editorDevtoolsPanelId('animations')}
        aria-labelledby={editorDevtoolsTabId('animations')}
        hidden={activeTab !== 'animations'}
      >
        {activeTab === 'animations' ? <AnimationsTab /> : null}
      </div>
      <div
        role='tabpanel'
        id={editorDevtoolsPanelId('onboarding')}
        aria-labelledby={editorDevtoolsTabId('onboarding')}
        hidden={activeTab !== 'onboarding'}
      >
        {activeTab === 'onboarding' ? <OnboardingTab /> : null}
      </div>
      <div
        role='tabpanel'
        id={editorDevtoolsPanelId('tour')}
        aria-labelledby={editorDevtoolsTabId('tour')}
        hidden={activeTab !== 'tour'}
      >
        {activeTab === 'tour' ? <TourTab /> : null}
      </div>
    </div>
  );
}
