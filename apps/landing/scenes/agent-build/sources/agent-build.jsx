import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { AgentWorkIndicator } from '@/features/agent/ui/AgentWorkIndicator';
import { CardSectionHeading } from '@/features/editor/templates/primary/CardSectionHeading';
import { EditorToolBars } from '@/features/editor/templates/primary/EditorToolBars';
import { Toolbar } from '@/features/editor/ui/toolbar';
import { AppShellRightPanelSurface } from '@/shared/app-shell/components/RightPanelSurface';
import { RIGHT_PANEL_MODULE_RADIUS } from '@/shared/app-shell/metrics';
// Their stylesheets, for the markup panels.capture.tsx renders from them.
import '@/features/editor/ui/layers';
import '@/features/editor/templates/primary/PropertiesPanel';

/**
 * The editor chrome around the agent-build canvas, rendered by the product's
 * own components: the Layers card as the sidebar draws it (its card and
 * heading; the tree inside comes from panels.capture.tsx), the right panel's
 * surface (the Properties panel inside it, likewise), the tools row, and the
 * indicator a frame's name carries while the agent works on it.
 * Prints JSON: { layers, properties, toolbar, indicator }, each card with a
 * {{content}} slot.
 */
const SLOT = '{{content}}';

const layers = renderToStaticMarkup(
  <FloatingContainer
    as='section'
    aria-label='Layers'
    radius={RIGHT_PANEL_MODULE_RADIUS}
    className='pointer-events-auto flex min-h-0 flex-col'
  >
    <CardSectionHeading id='layers-heading' open fullWidth onToggle={() => {}}>
      Layers
    </CardSectionHeading>
    <div
      className='flex min-h-0 flex-1 flex-col px-1'
      style={{ paddingBottom: 4 }}
    >
      {SLOT}
    </div>
  </FloatingContainer>,
);

const properties = renderToStaticMarkup(
  <AppShellRightPanelSurface>{SLOT}</AppShellRightPanelSurface>,
);

const toolbar = renderToStaticMarkup(
  <Toolbar.Provider orientation='horizontal'>
    <EditorToolBars />
  </Toolbar.Provider>,
);

process.stdout.write(
  JSON.stringify({
    layers,
    properties,
    toolbar,
    indicator: renderToStaticMarkup(<AgentWorkIndicator size='small' />),
  }),
);
