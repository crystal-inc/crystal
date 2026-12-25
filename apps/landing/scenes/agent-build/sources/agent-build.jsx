import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { ChevronDown } from '@repo/ui-kit/icons';
import { AgentWorkIndicator } from '@/features/agent/ui/AgentWorkIndicator';
import { EditorToolBar } from '@/features/editor/templates/primary/EditorToolBar';
import { Toolbar } from '@/features/editor/ui/toolbar';
import {
  PROPERTIES_PANEL_DEFAULT_HEIGHT,
  PROPERTIES_PANEL_DEFAULT_WIDTH,
  RIGHT_PANEL_MODULE_RADIUS,
} from '@/shared/app-shell/metrics';
import { SCROLL_FADE_MASK } from '@/shared/scroll/connectScrollFade';
import { CanvasCard, renderWindow } from '../../kit/chrome/window';
// Their stylesheets, for the markup panels.capture.tsx renders from them.
import '@/features/editor/ui/layers';
import '@/features/editor/templates/primary/PropertiesPanel';

/**
 * The editor chrome around the agent-build canvas, rendered by the product's
 * own components: the window, the Layers card (the tree inside comes from
 * panels.capture.tsx), the inspector's card as InspectorColumn.tsx draws one
 * that holds more than it shows (the properties inside it, likewise), the tools
 * row, and the indicator a frame's name carries while the agent works on it.
 * Prints JSON: { window, layers, properties, toolbar, indicator }, each card
 * with a {{content}} slot.
 */
const SLOT = '{{content}}';

const layers = renderToStaticMarkup(
  <CanvasCard label='Layers' className='has-[>:nth-child(2)]:pb-1'>
    <div className='flex min-h-0 flex-1 flex-col px-1'>{SLOT}</div>
  </CanvasCard>,
);

const properties = renderToStaticMarkup(
  <FloatingContainer
    tone='panel'
    radius={RIGHT_PANEL_MODULE_RADIUS}
    className='flex min-h-0 flex-col'
    style={{
      width: PROPERTIES_PANEL_DEFAULT_WIDTH,
      height: PROPERTIES_PANEL_DEFAULT_HEIGHT,
    }}
  >
    <div
      className='min-h-0 flex-1 overflow-hidden [--scroll-fade-end:16px]'
      style={{ maskImage: SCROLL_FADE_MASK.y }}
    >
      {SLOT}
    </div>
    <span className='mb-1 flex h-6 shrink-0 items-center justify-center text-app-label-muted'>
      <ChevronDown aria-hidden='true' size={16} />
    </span>
  </FloatingContainer>,
);

const toolbar = renderToStaticMarkup(
  <Toolbar.Provider orientation='horizontal'>
    <EditorToolBar />
  </Toolbar.Provider>,
);

process.stdout.write(
  JSON.stringify({
    window: renderWindow({ sidebarOpen: false }),
    layers,
    properties,
    toolbar,
    indicator: renderToStaticMarkup(<AgentWorkIndicator size='small' />),
  }),
);
