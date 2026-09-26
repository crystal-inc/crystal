import { useCallback, useRef, type CSSProperties } from "react";
import type { ProfileRecordingHost } from "@/platform";
import { DevtoolsHeader } from "./components/DevtoolsHeader";
import {
  DevtoolsTabs,
  editorDevtoolsPanelId,
  editorDevtoolsTabId,
} from "./components/DevtoolsTabs";
import { useEditorDevtools } from "./useEditorDevtools";
import { PANEL_W, usePanelPosition } from "./usePanelPosition";
import { PerformanceTab } from "./tabs/performance/PerformanceTab";
import { usePerformanceTab } from "./tabs/performance/usePerformanceTab";
import { LogsTab } from "./tabs/logs/LogsTab";
import { useLogsTab } from "./tabs/logs/useLogsTab";
import { AutocompleteTab } from "./tabs/autocomplete/AutocompleteTab";
import { DesignRunTab } from "./tabs/design-run/DesignRunTab";

interface EditorDevtoolsProps {
  /** Test seam; product builds use the capability installed on ClientHost. */
  profileRecordingHost?: ProfileRecordingHost;
}

export function EditorDevtools({ profileRecordingHost }: EditorDevtoolsProps = {}) {
  const logsVisibleRef = useRef(false);
  const isLogsVisible = useCallback(() => logsVisibleRef.current, []);
  const logs = useLogsTab(isLogsVisible);
  const { refreshActiveCount } = logs;
  const onVisibleTabChange = useCallback(
    (tab: "performance" | "logs" | "design-run" | "autocomplete" | null) => {
      logsVisibleRef.current = tab === "logs";
      if (tab === "logs") refreshActiveCount();
    },
    [refreshActiveCount],
  );
  const { open, activeTab, close, selectTab, isVisible } =
    useEditorDevtools(onVisibleTabChange);
  const isPerformanceVisible = useCallback(
    () => isVisible("performance"),
    [isVisible],
  );
  const performance = usePerformanceTab(
    isPerformanceVisible,
    profileRecordingHost,
  );
  const { pos, onHeaderPointerDown, onHeaderPointerMove, onHeaderPointerUp } =
    usePanelPosition();

  if (!open) return null;

  const panelStyle: CSSProperties = pos
    ? { left: pos.x, top: pos.y, width: PANEL_W }
    : { right: 8, top: 8, width: PANEL_W };

  return (
    <div
      role="dialog"
      aria-label="Editor devtools"
      data-editor-devtools-marker="CRYSTAL_EDITOR_DEVTOOLS"
      style={panelStyle}
      className="fixed z-50 rounded-md border border-border bg-bg/95 font-mono text-section-label text-foreground shadow-lg backdrop-blur"
    >
      <DevtoolsHeader
        onClose={close}
        onPointerDown={onHeaderPointerDown}
        onPointerMove={onHeaderPointerMove}
        onPointerUp={onHeaderPointerUp}
      />
      <DevtoolsTabs activeTab={activeTab} selectTab={selectTab} />
      <div
        role="tabpanel"
        id={editorDevtoolsPanelId("performance")}
        aria-labelledby={editorDevtoolsTabId("performance")}
        hidden={activeTab !== "performance"}
      >
        {activeTab === "performance" ? (
          <PerformanceTab state={performance} />
        ) : null}
      </div>
      <div
        role="tabpanel"
        id={editorDevtoolsPanelId("logs")}
        aria-labelledby={editorDevtoolsTabId("logs")}
        hidden={activeTab !== "logs"}
      >
        <LogsTab state={logs} />
      </div>
      <div
        role="tabpanel"
        id={editorDevtoolsPanelId("design-run")}
        aria-labelledby={editorDevtoolsTabId("design-run")}
        hidden={activeTab !== "design-run"}
        className="max-h-[70vh] overflow-y-auto"
      >
        {activeTab === "design-run" ? <DesignRunTab /> : null}
      </div>
      <div
        role="tabpanel"
        id={editorDevtoolsPanelId("autocomplete")}
        aria-labelledby={editorDevtoolsTabId("autocomplete")}
        hidden={activeTab !== "autocomplete"}
      >
        {activeTab === "autocomplete" ? <AutocompleteTab /> : null}
      </div>
    </div>
  );
}
