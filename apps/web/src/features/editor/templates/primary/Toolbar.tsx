import { useEffect, useRef, useState } from 'react';
import { useToolShortcuts, useActiveTool } from '@/features/editor/core/hooks';
import { Toolbar } from '@/features/editor/ui/toolbar';
import {
  MoveTool,
  HandTool,
  FrameTool,
  SliceTool,
  SectionTool,
  RectangleTool,
  EllipseTool,
  LineTool,
  ArrowTool,
  ImageTool,
  PenTool,
  PencilTool,
  TextTool,
  CommentTool,
  ComponentsTool,
  AiTool,
  AiChatInput,
} from '@/features/editor/ui/toolbar/tools';
import {
  MoveMenuTrigger,
  FrameMenuTrigger,
  ShapeMenuTrigger,
  PenMenuTrigger,
} from '@/features/editor/ui/toolbar/triggers';
import { useAiToolbarState } from '@/features/editor/ui/toolbar/hooks/useAiToolbarState';

const COLLAPSED_H = 42; // matches a toolbar pill: h-10 (40) + Pill p-1 (8)
const EXPANDED_H = 100; // focused composer height (spec)
const ROW_GAP = 8; // gap-2 — equals the horizontal inter-pill gap
const RADIUS_MS = 150; // radius (AiChatInput) settles first; height waits this long
const HEIGHT_MS = 250; // height transition duration
const CLOSE_MS = HEIGHT_MS + 10; // keep the composer mounted while the close anim runs

export function PrimaryToolbar() {
  useToolShortcuts();
  const { activeTool, setTool } = useActiveTool();
  const { aiActive, toggleAi, focused, onFocus, onBlur } = useAiToolbarState();

  // Stagger the focus-driven expand/collapse: radius animates first (in
  // AiChatInput, no delay), THEN height — both at once glitches the rounded clip.
  // Open/close frames (0↔collapsed, radius unchanged) keep zero delay so toggling
  // AI stays snappy. isOpenFrame is the render AI just turned on.
  const prevAiActive = useRef(aiActive);
  const isOpenFrame = aiActive && !prevAiActive.current;
  useEffect(() => {
    prevAiActive.current = aiActive;
  });
  const heightDelayMs = aiActive && !isOpenFrame ? RADIUS_MS : 0;

  // Keep the composer mounted through its close animation: when AI turns off we
  // animate the row height to 0 and only THEN unmount, so it shrinks instead of
  // vanishing. expandedForRender freezes the expanded flag during the close so
  // the radius stays put (no swap to full-rounded when closing from extended).
  const [mounted, setMounted] = useState(aiActive);
  const expandedRef = useRef(focused);
  if (aiActive) expandedRef.current = focused;
  const expandedForRender = aiActive ? focused : expandedRef.current;
  useEffect(() => {
    if (aiActive) {
      setMounted(true);
      return;
    }
    const t = setTimeout(() => setMounted(false), CLOSE_MS);
    return () => clearTimeout(t);
  }, [aiActive]);

  return (
    <Toolbar.Provider orientation='horizontal' variant='default'>
      {/* inline-flex column → width tracks the static toolbar row; the AI row
          stretches to it via w-full. */}
      <div className='inline-flex flex-col'>
        {/* Gradient defs for active-tool (blue) + AI (pink) icons. */}
        <svg width='0' height='0' aria-hidden className='absolute'>
          <defs>
            <linearGradient id='tool-icon-grad' x1='1' y1='1' x2='0' y2='0'>
              <stop offset='0' stopColor='var(--primary)' />
              <stop offset='1' stopColor='var(--primary-grad-end)' />
            </linearGradient>
            <linearGradient id='ai-icon-grad' x1='1' y1='1' x2='0' y2='0'>
              <stop offset='0' stopColor='var(--ai)' />
              <stop offset='1' stopColor='var(--ai-grad-end)' />
            </linearGradient>
          </defs>
        </svg>

        {/* AI input row — height 0 (off) → 48 (collapsed) → 100 (focused).
            The row is always mounted so the height transition runs; AiChatInput
            mounts only while AI is active and fills h-full (its own
            overflow-hidden clips content during the grow; the glass drop-shadow
            still draws outside). */}
        <div
          className='w-full ease-out'
          style={{
            height: aiActive ? (focused ? EXPANDED_H : COLLAPSED_H) : 0,
            marginBottom: aiActive ? ROW_GAP : 0,
            transitionProperty: 'height, margin-bottom',
            transitionDuration: `${HEIGHT_MS}ms`,
            transitionTimingFunction: 'ease-out',
            transitionDelay: `${heightDelayMs}ms`,
          }}
        >
          {mounted && (
            <AiChatInput
              expanded={expandedForRender}
              onFocus={onFocus}
              onBlur={onBlur}
            />
          )}
        </div>

        {/* Static toolbar row — identical in every state. */}
        <div className='flex items-center gap-2'>
          <Toolbar.Bar className='!p-0'>
            <Toolbar.Menu
              active={activeTool === 'move'}
              onPrimaryClick={() => setTool('move')}
              className='!w-10 !h-10'
            >
              <Toolbar.Menu.Trigger>
                <MoveMenuTrigger />
              </Toolbar.Menu.Trigger>
              <Toolbar.Menu.Items>
                <MoveTool />
                <HandTool />
              </Toolbar.Menu.Items>
            </Toolbar.Menu>
          </Toolbar.Bar>

          <Toolbar.Bar>
            <Toolbar.Menu
              active={activeTool === 'frame'}
              onPrimaryClick={() => setTool('frame')}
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
              active={activeTool === 'shapes'}
              onPrimaryClick={() => setTool('shapes')}
            >
              <Toolbar.Menu.Trigger>
                <ShapeMenuTrigger />
              </Toolbar.Menu.Trigger>
              <Toolbar.Menu.Items>
                <RectangleTool />
                <EllipseTool />
                <LineTool />
                <ArrowTool />
                <ImageTool />
              </Toolbar.Menu.Items>
            </Toolbar.Menu>
            <Toolbar.Menu
              active={activeTool === 'pen'}
              onPrimaryClick={() => setTool('pen')}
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
          </Toolbar.Bar>

          <Toolbar.Bar>
            <CommentTool />
            <ComponentsTool />
          </Toolbar.Bar>

          <Toolbar.Bar>
            <AiTool active={aiActive} onClick={toggleAi} />
          </Toolbar.Bar>
        </div>
      </div>
    </Toolbar.Provider>
  );
}
