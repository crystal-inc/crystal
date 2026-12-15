import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { ChevronDown } from '@repo/ui-kit/icons';
import { AgentWorkIndicator } from '@/features/agent/ui/AgentWorkIndicator';
import { CardSectionHeading } from '@/features/editor/templates/primary/CardSectionHeading';
import { EditorToolBars } from '@/features/editor/templates/primary/EditorToolBars';
import { ZoomCapsule } from '@/features/editor/templates/primary/InspectorControls';
import { Toolbar } from '@/features/editor/ui/toolbar';
import { layerRowIndent } from '@/features/editor/ui/layers/layerRowMetrics';
import { NODE_TYPE_ICONS } from '@/features/editor/ui/shared/nodeTypeIcons';
import { RIGHT_PANEL_MODULE_RADIUS } from '@/shared/app-shell/metrics';
import { LAYERS } from '../board.mjs';

/**
 * The editor chrome around the hero canvas, rendered by the product's own
 * components: the Layers card (its card and heading; rows in the classes of
 * ui/layers/components/Row.tsx, which needs a live document to render), the
 * tools row and the zoom capsule, plus the indicator a frame's name carries
 * while the agent works on it. Prints JSON: { layers, toolbar, zoom, indicator }.
 */
const layers = LAYERS;

/** One row of the tree, as Row.tsx draws an idle (unselected) layer. */
function LayerRow({
  id,
  of,
  name,
  type,
  depth = 0,
  parent = false,
  expanded = false,
}) {
  const Icon = NODE_TYPE_ICONS[type];
  return (
    <div
      data-layer={of ?? id}
      className='group/layer-row flex items-center justify-between w-full text-left h-7 pr-3 rounded-md text-section-label text-foreground'
      style={{ paddingLeft: layerRowIndent(depth) }}
    >
      <span className='flex min-w-0 flex-1 items-center gap-1.5'>
        <span className='shrink-0 text-foreground-muted'>
          <Icon size={12} />
        </span>
        <span className='min-w-0 truncate'>{name}</span>
      </span>
      {parent ? (
        <span className='flex shrink-0 items-center'>
          <span className='ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center'>
            <ChevronDown
              size={12}
              className={`text-foreground-muted${expanded ? '' : ' -rotate-90'}`}
            />
          </span>
        </span>
      ) : null}
    </div>
  );
}

const card = renderToStaticMarkup(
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
      <div className='layers-tree flex flex-col'>
        {layers.map((layer) => (
          <LayerRow key={layer.id} {...layer} />
        ))}
      </div>
    </div>
  </FloatingContainer>,
);

const toolbar = renderToStaticMarkup(
  <Toolbar.Provider orientation='horizontal'>
    <EditorToolBars />
  </Toolbar.Provider>,
);

process.stdout.write(
  JSON.stringify({
    layers: card,
    toolbar,
    zoom: renderToStaticMarkup(<ZoomCapsule label='Zoom'>100%</ZoomCapsule>),
    indicator: renderToStaticMarkup(<AgentWorkIndicator size='small' />),
  }),
);
