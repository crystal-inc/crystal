// Loaded by apps/native's canvasScrollList.webkit.test.ts, which drives it in WebKit: a step with
// a scrolling list on a pan-zoom canvas, whose content the test changes while the list scrolls.
import '@/styles/index.css';
import { createElement as h, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CanvasScrollList } from '@/shared/pan-zoom/CanvasScrollList';
import { useCanvasPanZoom } from '@/shared/pan-zoom/useCanvasPanZoom';

const LIMITS = { minScale: 0.5, maxScale: 8, travel: 10 };
const ROWS = 30;

function Row({ name }: { name: string }) {
  const [checked, setChecked] = useState(false);
  return h(
    'button',
    {
      role: 'checkbox',
      'aria-checked': checked,
      onClick: () => setChecked(!checked),
      style: { height: 44, flexShrink: 0 },
    },
    name,
    checked && h('span', null, ' ✓'),
  );
}

function Step() {
  const { surfaceProps, contentProps } = useCanvasPanZoom(LIMITS);
  const [rows, setRows] = useState(ROWS);
  const [error, setError] = useState(false);
  Object.assign(globalThis, {
    __setRows: setRows,
    __removeRow: () => setRows((count) => count - 1),
    __toggleError: () => setError((shown) => !shown),
  });
  const { style, ...content } = contentProps;
  return h(
    'div',
    {
      ...surfaceProps,
      'data-canvas': '',
      style: {
        ...surfaceProps.style,
        position: 'absolute',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      },
    },
    h(
      'section',
      { ...content, style: { ...style, width: 360 } },
      h('h1', null, 'Step'),
      h(CanvasScrollList, {
        role: 'group',
        'aria-label': 'Apps',
        className: 'canvas-list',
        contentClassName: 'canvas-rows',
        children: Array.from({ length: rows }, (_, index) =>
          h(Row, { key: index, name: `App ${index}` }),
        ),
      }),
      error && h('p', { role: 'alert' }, 'Failed'),
      h('button', null, 'Next'),
    ),
  );
}

document.head.append(
  Object.assign(document.createElement('style'), {
    textContent:
      '.canvas-list{max-height:var(--room,200px)}.canvas-rows{display:flex;flex-direction:column}',
  }),
);
createRoot(document.body.appendChild(document.createElement('div'))).render(
  h(Step),
);
