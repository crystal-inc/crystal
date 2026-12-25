import { useId, useState, type ReactNode, type Ref } from 'react';
import {
  useCanvasOptions,
  usePageHeader,
} from '@/features/editor/core/hooks/useEditorChrome';
import { LiveModeSwitch } from '@/features/editor/ui/live-mode/LiveModeSwitch';
import { CanvasColorControl } from '@/features/editor/ui/values/color/CanvasColorControl';
import {
  PANEL_CARD_CLASS,
  PANEL_CARD_CLOSED_WIDTH,
  PANEL_CARD_GAP,
  RIGHT_PANEL_MODULE_RADIUS,
} from '@/shared/app-shell';
import { Switch } from '@/shared/components/Switch';
import { PanelFold } from '@/shared/panel';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { FIELD_BUTTON_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import { cn } from '@repo/ui-kit/utils/cn';
import { CardSectionHeading } from './CardSectionHeading';
import { EditorZoomControl } from './InspectorControls';
import { MainCanvasScope } from './MainCanvasScope';
import { WorkingAgents } from './WorkingAgents';
import type { WorkSpaceSessionItem } from './WorkSpaceContext';

/** Its heading is the longer one. */
const AGENTS_CLOSED_WIDTH = 160;

/**
 * The cards over the canvas's top right corner: the agents at work on the
 * file, then the canvas's own options, which give way to the inspector while
 * something is selected.
 */
export function CanvasCards({
  elementRef,
  width,
  chats,
  options,
}: {
  elementRef?: Ref<HTMLDivElement>;
  /** Of an open card; a closed one narrows to its heading. */
  width: number;
  chats: readonly WorkSpaceSessionItem[];
  options: boolean;
}) {
  const canvas = useCanvasOptions();
  const [agentsOpen, setAgentsOpen] = useState(true);
  return (
    <div
      ref={elementRef}
      className='flex flex-col items-end'
      style={{ gap: PANEL_CARD_GAP }}
    >
      {chats.length > 0 ? (
        <PanelFold
          open={agentsOpen}
          size={width}
          foldedSize={AGENTS_CLOSED_WIDTH}
        >
          <Card label='Agents'>
            <WorkingAgents
              chats={chats}
              open={agentsOpen}
              setOpen={setAgentsOpen}
            />
          </Card>
        </PanelFold>
      ) : null}
      {options ? (
        <PanelFold
          open={canvas.open}
          size={width}
          foldedSize={PANEL_CARD_CLOSED_WIDTH}
        >
          <Card label='Canvas' className='has-[>:nth-child(2)]:pb-3'>
            <CanvasOptions {...canvas} />
          </Card>
        </PanelFold>
      ) : null}
    </div>
  );
}

function Card({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <FloatingContainer
      as='section'
      tone='panel'
      aria-label={label}
      radius={RIGHT_PANEL_MODULE_RADIUS}
      className={cn(PANEL_CARD_CLASS, 'pointer-events-auto', className)}
    >
      {children}
    </FloatingContainer>
  );
}

function CanvasOptions({ open, setOpen }: ReturnType<typeof useCanvasOptions>) {
  const headingId = useId();
  const header = usePageHeader();
  return (
    <>
      <CardSectionHeading
        id={headingId}
        open={open}
        onToggle={() => setOpen(!open)}
      >
        Canvas
      </CardSectionHeading>
      {open ? (
        // Two to a row, on the fields' grid of the properties, which stand in the
        // same place.
        <div className='grid grid-cols-2 gap-2 px-4 [--spacing-control:24px]'>
          <Option label='Header'>
            <Switch
              size='compact'
              label='Header'
              checked={header.open}
              disabled={header.toggle === null}
              onChange={() => header.toggle?.()}
            />
          </Option>
          {/* What the header holds stays in reach while it is hidden. */}
          {header.open ? null : (
            <>
              <Option label='Live mode'>
                <LiveModeSwitch />
              </Option>
              <EditorZoomControl field />
            </>
          )}
          <MainCanvasScope>
            <CanvasColorControl />
          </MainCanvasScope>
        </div>
      ) : null}
    </>
  );
}

/** A switch in a field's box, with its name before it, which can be pressed too. */
function Option({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className={cn(FIELD_BUTTON_CLASS, 'pr-1 pl-2')}>
      <span className='min-w-0 flex-1'>{label}</span>
      {children}
    </label>
  );
}
