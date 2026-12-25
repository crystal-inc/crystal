import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AgentWorkIndicator } from '@/features/agent/ui/AgentWorkIndicator';
import { EditorToolBar } from '@/features/editor/templates/primary/EditorToolBar';
import { Toolbar } from '@/features/editor/ui/toolbar';
import { CanvasCard, renderWindow } from '../../kit/chrome/window';

/**
 * The editor chrome around the hero canvas, rendered by the product's own
 * components: the window, the folded Layers card and the tools row, plus the
 * indicator a frame's name carries while the agent works on it. Prints JSON: { window, layers, toolbar, indicator }.
 */
const layers = renderToStaticMarkup(<CanvasCard label='Layers' />);

const toolbar = renderToStaticMarkup(
  <Toolbar.Provider orientation='horizontal'>
    <EditorToolBar />
  </Toolbar.Provider>,
);

process.stdout.write(
  JSON.stringify({
    window: renderWindow({
      sidebarOpen: true,
      chats: [
        { title: 'Mobile and variants', works: true },
        { title: 'Landing page' },
        { title: 'Brand and tokens' },
      ],
    }),
    layers,
    toolbar,
    indicator: renderToStaticMarkup(<AgentWorkIndicator size='small' />),
  }),
);
