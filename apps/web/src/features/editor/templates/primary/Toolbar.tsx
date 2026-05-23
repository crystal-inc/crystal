import { useEffect, useRef, useState } from 'react'
import { Glass } from '@repo/ui-kit/containers/Glass'
import { cn } from '@repo/ui-kit/utils/cn'
import { useToolShortcuts, useActiveTool } from '@/features/editor/core/hooks'
import { Toolbar } from '@/features/editor/ui/toolbar'
import {
  MoveTool, HandTool, FrameTool, SliceTool, SectionTool,
  RectangleTool, EllipseTool, LineTool, ArrowTool, ImageTool,
  PenTool, PencilTool, TextTool, CommentTool, ComponentsTool,
  AiTool, AiChatInput,
} from '@/features/editor/ui/toolbar/tools'
import {
  MoveMenuTrigger, FrameMenuTrigger, ShapeMenuTrigger, PenMenuTrigger,
} from '@/features/editor/ui/toolbar/triggers'

// Layout dimensions (logical px). Computed from the inactive toolbar's natural
// pill widths — if pills are added/removed these need a re-measure.
const COL_WIDTH = 384       // total toolbar width (active AND inactive)
const CHAT_WIDTH = 331      // chat input width in default state (= COL_WIDTH − AI pill − gap)
const ROW1_HEIGHT = 40      // chat row fixed height when expanded
const ROW_GAP = 8           // gap between row 1 and row 2 when expanded
const AI_TRANSLATE_Y = ROW1_HEIGHT + ROW_GAP // 48 — AI slide distance on hover

/** Thin glass pill shown in place of the chat input while the tool row is
 *  hovered — same height as the compact tool row. Purely decorative. */
function CollapsedChatStrip() {
  return (
    <Glass>
      <div
        aria-hidden
        className="h-6 rounded-full w-full flex items-center px-4"
      >
        <span className="text-xs text-foreground/40">•••</span>
      </div>
    </Glass>
  )
}

export function PrimaryToolbar() {
  useToolShortcuts()
  const { activeTool, setTool } = useActiveTool()
  const [aiActive, setAiActive] = useState(false)
  const [hovering, setHovering] = useState(false)
  // When AI is freshly activated, the user's cursor is sitting where the AI
  // button used to be — which is now row 2's right edge. Without a guard the
  // row-2 mouseenter would auto-fire and snap us into hover state, hiding the
  // chat the user just opened. `hasInteracted` flips true only after the mouse
  // genuinely leaves the row-2/AI area, re-enabling auto-hover.
  const [hasInteracted, setHasInteracted] = useState(false)
  // `overflow-hidden` is needed on row 1 during the expand animation (to clip
  // the 40px-tall chat input while the row grows from 0) and in the collapsed
  // state — but it also clips the chat input's glass drop shadow. Drop the
  // clip once the expand transition finishes so the shadow is visible.
  const [chatExpanded, setChatExpanded] = useState(false)
  const row2Ref = useRef<HTMLDivElement>(null)
  const aiRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (aiActive) {
      setHasInteracted(false)
      setHovering(false)
      const t = setTimeout(() => setChatExpanded(true), 300)
      return () => clearTimeout(t)
    } else {
      // Reset hover/interaction state on deactivate too — otherwise the AI
      // pill would keep its translateY(48) (from the hovered row-2 position)
      // and slide below the now-collapsed toolbar instead of staying inline.
      setChatExpanded(false)
      setHovering(false)
      setHasInteracted(false)
    }
  }, [aiActive])

  // Treat row 2 + the AI pill as a single hover area: leaving one but moving
  // to the other shouldn't toggle hover off → otherwise the AI bounces back.
  const handleAreaEnter = () => {
    if (!hasInteracted) return
    setHovering(true)
  }
  const handleAreaLeave = (e: React.MouseEvent, otherRef: React.RefObject<HTMLDivElement | null>) => {
    if (otherRef.current?.contains(e.relatedTarget as Node | null)) return
    setHasInteracted(true)
    setHovering(false)
  }

  // Compact toolbar only when AI is active AND user is NOT hovering the tool row.
  const isCompact = aiActive && !hovering

  // Unified tool pills — natural widths when inactive / on hover; Tools pill
  // stretches via flex-1 only in active compact (paseczek) state.
  const toolPills = (
    <>
      <Toolbar.Bar className="!p-0">
        <Toolbar.Menu
          active={activeTool === 'move'}
          onPrimaryClick={() => setTool('move')}
          className={isCompact ? '!w-10 !h-6' : '!w-10 !h-10'}
        >
          <Toolbar.Menu.Trigger><MoveMenuTrigger /></Toolbar.Menu.Trigger>
          <Toolbar.Menu.Items>
            <MoveTool />
            <HandTool />
          </Toolbar.Menu.Items>
        </Toolbar.Menu>
      </Toolbar.Bar>

      <Toolbar.Bar className={isCompact ? '!flex-1 !justify-around' : ''}>
        <Toolbar.Menu active={activeTool === 'frame'} onPrimaryClick={() => setTool('frame')}>
          <Toolbar.Menu.Trigger><FrameMenuTrigger /></Toolbar.Menu.Trigger>
          <Toolbar.Menu.Items>
            <FrameTool />
            <SliceTool />
            <SectionTool />
          </Toolbar.Menu.Items>
        </Toolbar.Menu>
        <Toolbar.Menu active={activeTool === 'shapes'} onPrimaryClick={() => setTool('shapes')}>
          <Toolbar.Menu.Trigger><ShapeMenuTrigger /></Toolbar.Menu.Trigger>
          <Toolbar.Menu.Items>
            <RectangleTool />
            <EllipseTool />
            <LineTool />
            <ArrowTool />
            <ImageTool />
          </Toolbar.Menu.Items>
        </Toolbar.Menu>
        <Toolbar.Menu active={activeTool === 'pen'} onPrimaryClick={() => setTool('pen')}>
          <Toolbar.Menu.Trigger><PenMenuTrigger /></Toolbar.Menu.Trigger>
          <Toolbar.Menu.Items>
            <PenTool />
            <PencilTool />
          </Toolbar.Menu.Items>
        </Toolbar.Menu>
        <TextTool />
      </Toolbar.Bar>

      <Toolbar.Bar>
        <CommentTool />
        <ComponentsTool />
      </Toolbar.Bar>
    </>
  )

  // Single unified layout — row 1 collapses to height 0 when AI is inactive
  // so toggling the AI button just animates row 1 in/out (and the tool pills
  // transition compact↔normal via the toolbar `compact` variant). The AI pill
  // is absolutely positioned top-right of the column; as the column grows
  // (row 1 expanding) it naturally slides up with the column's top edge.
  return (
    <Toolbar.Provider orientation="horizontal" variant={isCompact ? 'compact' : 'default'}>
      <div className="relative" style={{ width: COL_WIDTH }}>
        <div className="flex flex-col">
          {/* Row 1 — chat. Height + bottom margin collapse to 0 when AI is
              inactive; expand to ROW1_HEIGHT + ROW_GAP on activation. */}
          <div
            className={cn(
              'transition-[height,margin-bottom] duration-300 ease-out',
              !chatExpanded && 'overflow-hidden',
            )}
            style={{
              height: aiActive ? ROW1_HEIGHT : 0,
              marginBottom: aiActive ? ROW_GAP : 0,
            }}
          >
            <div className="flex items-center" style={{ height: ROW1_HEIGHT }}>
              <div
                className="relative h-full transition-[width] duration-300 ease-out"
                style={{ width: hovering ? COL_WIDTH : CHAT_WIDTH }}
              >
                <div
                  className={cn(
                    'transition-opacity duration-200 ease-out',
                    hovering && 'opacity-0 pointer-events-none',
                  )}
                >
                  <AiChatInput />
                </div>
                <div
                  className={cn(
                    'absolute inset-0 flex items-center transition-opacity duration-200 ease-out',
                    hovering ? 'opacity-100' : 'opacity-0 pointer-events-none',
                  )}
                >
                  <CollapsedChatStrip />
                </div>
              </div>
            </div>
          </div>

          {/* Row 2 — tool pills. Tools pill stretches (flex-1) in active
              default → fills the row end-to-end. In inactive / hover the
              pills sit at natural widths; the trailing slack on the right
              is where the absolute AI pill sits (no inline placeholder so
              Tools can stretch to its natural fill width). */}
          <div
            ref={row2Ref}
            className="flex items-center gap-2"
            style={{ width: COL_WIDTH }}
            onMouseEnter={aiActive ? handleAreaEnter : undefined}
            onMouseLeave={aiActive ? (e) => handleAreaLeave(e, aiRef) : undefined}
          >
            {toolPills}
          </div>
        </div>

        {/* AI pill — absolute top-right of column. In inactive mode column
            top == row 2 top → AI sits at the tools row's right end. On
            activation row 1 expands above row 2 → column top moves up →
            AI naturally slides up to row 1's right end. On tool-row hover
            translateY drops it back down to row 2. */}
        <div
          ref={aiRef}
          className="absolute top-0 right-0 z-10 transition-transform duration-300 ease-out"
          style={{ transform: hovering ? `translateY(${AI_TRANSLATE_Y}px)` : 'translateY(0)' }}
          onMouseLeave={aiActive ? (e) => handleAreaLeave(e, row2Ref) : undefined}
        >
          <Toolbar.Bar>
            <AiTool active={aiActive} onClick={() => setAiActive((v) => !v)} />
          </Toolbar.Bar>
        </div>
      </div>
    </Toolbar.Provider>
  )
}
