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
import { useAiToolbarState } from '@/features/editor/ui/toolbar/hooks/useAiToolbarState'

// Layout dimensions (logical px) — derived from Tailwind class sizes and the
// shape of each pill. Adding/removing a tool means editing the corresponding
// pill-width formula below; COL_WIDTH (the composer + tool-row width) stays in
// sync automatically.
const W_4 = 16              // Tailwind w-4
const W_8 = 32              // Tailwind w-8
const W_10 = 40             // Tailwind w-10
const PILL_P_1 = 8          // non-solo Pill padding (4px each side)
const PILL_GAP = 8          // gap-2 between pills

// One Menu trigger = icon button + chevron. Chevron's -ml-1 (-4) overlap and
// mr-1 (+4) trailing margin net to its w-4 (16) width contribution.
const MENU_TRIGGER_W = W_8 + W_4              // 48

// Per-pill natural widths.
const MOVE_PILL_W      = W_10 + W_4            // 56  — Move menu (w-10 trigger) + chevron, solo (!p-0)
const TOOLS_PILL_W     = 3 * MENU_TRIGGER_W + W_8 + PILL_P_1 // 184 — 3 menus + TextTool + padding
const COMMENTS_PILL_W  = 2 * W_8 + PILL_P_1    // 72  — Comment + Components + padding
const AI_PILL_W        = W_10                  // 40  — AiTool, solo (!p-0)

// Active-toolbar dimensions.
const COL_WIDTH = MOVE_PILL_W + PILL_GAP + TOOLS_PILL_W + PILL_GAP + COMMENTS_PILL_W + PILL_GAP + AI_PILL_W // 376
const COLLAPSED_H = W_10                            // 40 — chat row height while the tool row is hovered (paseczek)
const COMPOSER_MIN_H = 80                           // initial row-1 height before the composer is measured
const ROW_GAP = PILL_GAP                            // 8 — vertical gap between row 1 and row 2
const AI_TRANSLATE_Y = COLLAPSED_H + ROW_GAP        // 48 — AI slide distance on hover (lands on the tool row)

// While AI is active the AI sparkle sits as a bare badge in the composer's
// top-right corner, mirroring the send arrow: its center lands the same 30px
// in from the right edge and 24px down from the top as the send button sits
// from the right/bottom — so the two read as an even vertical column.
const AI_BADGE_X = -11
const AI_BADGE_Y = 5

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
  const { aiActive, toggleAi, hovering, chatExpanded, row2Ref, aiRef, onAreaEnter, onRow2Leave, onAiLeave } =
    useAiToolbarState()

  // Row 1 tracks the composer's natural height (auto-grows as the user types).
  // While the tool row is hovered the row collapses to COLLAPSED_H (paseczek).
  const composerRef = useRef<HTMLDivElement>(null)
  const [composerH, setComposerH] = useState(COMPOSER_MIN_H)
  useEffect(() => {
    const el = composerRef.current
    if (!el) return
    const measure = () => setComposerH(el.offsetHeight)
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    measure()
    return () => ro.disconnect()
  }, [aiActive])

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
        {/* Gradient defs for active-tool (blue) + AI (pink) icons — referenced
            by .tool-icon-gradient / .ai-icon-gradient. Subtle 45° base→lighter
            toward the top-left. objectBoundingBox so each icon gets its own. */}
        <svg width="0" height="0" aria-hidden className="absolute">
          <defs>
            <linearGradient id="tool-icon-grad" x1="1" y1="1" x2="0" y2="0">
              <stop offset="0" stopColor="var(--primary)" />
              <stop offset="1" stopColor="var(--primary-grad-end)" />
            </linearGradient>
            <linearGradient id="ai-icon-grad" x1="1" y1="1" x2="0" y2="0">
              <stop offset="0" stopColor="var(--ai)" />
              <stop offset="1" stopColor="var(--ai-grad-end)" />
            </linearGradient>
          </defs>
        </svg>
        <div className="flex flex-col">
          {/* Row 1 — chat. Height + bottom margin collapse to 0 when AI is
              inactive; on activation expand to the composer's measured height
              (which auto-grows with typed text). While the tool row is hovered
              the row collapses to COLLAPSED_H and the composer crossfades to a
              thin strip. overflow-hidden stays on while collapsing/hovering so
              the tall composer is clipped; it's dropped once expanded + idle so
              the composer's drop shadow shows. */}
          <div
            className={cn(
              'transition-[height,margin-bottom] duration-300 ease-out',
              (!chatExpanded || hovering) && 'overflow-hidden',
            )}
            style={{
              height: aiActive ? (hovering ? COLLAPSED_H : composerH) : 0,
              marginBottom: aiActive ? ROW_GAP : 0,
            }}
          >
            <div className="relative" style={{ width: COL_WIDTH }}>
              <div
                ref={composerRef}
                className={cn(
                  'transition-opacity duration-200 ease-out',
                  hovering && 'opacity-0 pointer-events-none',
                )}
              >
                <AiChatInput />
              </div>
              <div
                className={cn(
                  'absolute top-0 left-0 right-0 flex items-center transition-opacity duration-200 ease-out',
                  hovering ? 'opacity-100' : 'opacity-0 pointer-events-none',
                )}
                style={{ height: COLLAPSED_H }}
              >
                <CollapsedChatStrip />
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
            onMouseEnter={aiActive ? onAreaEnter : undefined}
            onMouseLeave={aiActive ? onRow2Leave : undefined}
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
          style={{
            transform: aiActive
              ? hovering
                ? `translateY(${AI_TRANSLATE_Y}px)`
                : `translate(${AI_BADGE_X}px, ${AI_BADGE_Y}px)`
              : 'translateY(0)',
          }}
          onMouseLeave={aiActive ? onAiLeave : undefined}
        >
          {/* Badge state (AI active, tool row idle): bare sparkle icon in the
              composer's top-right corner — no glass circle. Inactive / hovered:
              wrapped in a Toolbar.Bar pill so it reads as part of the toolbar. */}
          {aiActive && !hovering ? (
            <AiTool active onClick={toggleAi} />
          ) : (
            <Toolbar.Bar>
              <AiTool active={aiActive} onClick={toggleAi} />
            </Toolbar.Bar>
          )}
        </div>
      </div>
    </Toolbar.Provider>
  )
}
