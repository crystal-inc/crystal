import type { CSSProperties } from "react";
import { useToolShortcuts, useActiveTool } from "@/features/editor/core/hooks";
import { Toolbar } from "@/features/editor/ui/toolbar";
import {
  MoveTool,
  HandTool,
  FrameTool,
  SliceTool,
  SectionTool,
  RectangleTool,
  EllipseTool,
  PolygonTool,
  StarTool,
  LineTool,
  ArrowTool,
  ImageTool,
  PenTool,
  PencilTool,
  TextTool,
  CommentTool,
  ComponentsTool,
} from "@/features/editor/ui/toolbar/tools";
import {
  MoveMenuTrigger,
  FrameMenuTrigger,
  ShapeMenuTrigger,
  PenMenuTrigger,
} from "@/features/editor/ui/toolbar/triggers";

const TOOLBAR_SURFACE_STYLE: CSSProperties = {
  background: "#ffffff",
  border: "none",
  boxShadow: "var(--editor-surface-shadow)",
  backdropFilter: "none",
  WebkitBackdropFilter: "none",
};

export function PrimaryToolbar() {
  useToolShortcuts();
  const { activeTool, setTool } = useActiveTool();

  return (
    <Toolbar.Provider orientation="horizontal">
      <div role="toolbar" aria-label="Editor tools">
        <Toolbar.Bar
          className="!px-2 !py-1 gap-0.5"
          style={TOOLBAR_SURFACE_STYLE}
        >
          <Toolbar.Menu
            active={activeTool === "move"}
            label="Move"
            onPrimaryClick={() => setTool("move")}
          >
            <Toolbar.Menu.Trigger>
              <MoveMenuTrigger />
            </Toolbar.Menu.Trigger>
            <Toolbar.Menu.Items>
              <MoveTool />
              <HandTool />
            </Toolbar.Menu.Items>
          </Toolbar.Menu>
          <Toolbar.Menu
            active={activeTool === "frame" || activeTool === "section"}
            label="Frame"
            onPrimaryClick={() => setTool("frame")}
          >
            <Toolbar.Menu.Trigger>
              <FrameMenuTrigger />
            </Toolbar.Menu.Trigger>
            <Toolbar.Menu.Items>
              <FrameTool />
              <SliceTool />
              <SectionTool />
            </Toolbar.Menu.Items>
          </Toolbar.Menu>
          <Toolbar.Menu
            active={activeTool === "shapes"}
            label="Shapes"
            onPrimaryClick={() => setTool("shapes")}
          >
            <Toolbar.Menu.Trigger>
              <ShapeMenuTrigger />
            </Toolbar.Menu.Trigger>
            <Toolbar.Menu.Items>
              <RectangleTool />
              <EllipseTool />
              <PolygonTool />
              <StarTool />
              <LineTool />
              <ArrowTool />
              <ImageTool />
            </Toolbar.Menu.Items>
          </Toolbar.Menu>
          <Toolbar.Menu
            active={activeTool === "pen"}
            label="Pen"
            onPrimaryClick={() => setTool("pen")}
          >
            <Toolbar.Menu.Trigger>
              <PenMenuTrigger />
            </Toolbar.Menu.Trigger>
            <Toolbar.Menu.Items>
              <PenTool />
              <PencilTool />
            </Toolbar.Menu.Items>
          </Toolbar.Menu>
          <TextTool />
          <CommentTool />
          <ComponentsTool />
        </Toolbar.Bar>
      </div>
    </Toolbar.Provider>
  );
}
