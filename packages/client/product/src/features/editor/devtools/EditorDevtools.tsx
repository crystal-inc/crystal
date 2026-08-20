import { useCallback, useRef, type CSSProperties } from "react";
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

export function EditorDevtools() {
  const logsVisibleRef = useRef(false);
  const isLogsVisible = useCallback(() => logsVisibleRef.current, []);
  const logs = useLogsTab(isLogsVisible);
  const { refreshActiveCount } = logs;
  const onVisibleTabChange = useCallback(
    (tab: "performance" | "logs" | null) => {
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
  const performance = usePerformanceTab(isPerformanceVisible);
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
      className="absolute z-50 rounded-md border border-border bg-bg/95 font-mono text-section-label text-foreground shadow-lg backdrop-blur"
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
        <PerformanceTab state={performance} />
      </div>
      <div
        role="tabpanel"
        id={editorDevtoolsPanelId("logs")}
        aria-labelledby={editorDevtoolsTabId("logs")}
        hidden={activeTab !== "logs"}
      >
        <LogsTab state={logs} />
      </div>
    </div>
  );
}
