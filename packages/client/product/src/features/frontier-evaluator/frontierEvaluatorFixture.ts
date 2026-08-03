import type { FrontierEvaluatorViewStateV1 } from './contracts';

const LOCAL_RENDER_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL9JwAAAABJRU5ErkJggg==';

export const frontierEvaluatorFixtureState = {
  kind: 'ready',
  candidates: [
    {
      blindLabel: 'Study Cedar',
      floor: { kind: 'not-evaluated' },
      canonical: {
        kind: 'image',
        dataUrl: LOCAL_RENDER_PNG_DATA_URL,
        altText: 'Canonical render for Study Cedar',
      },
      contextual: {
        kind: 'image',
        dataUrl: LOCAL_RENDER_PNG_DATA_URL,
        altText: 'Contextual render for Study Cedar',
      },
    },
    {
      blindLabel: 'Study Lumen',
      floor: { kind: 'not-evaluated' },
      canonical: {
        kind: 'image',
        dataUrl: LOCAL_RENDER_PNG_DATA_URL,
        altText: 'Canonical render for Study Lumen',
      },
      contextual: {
        kind: 'image',
        dataUrl: LOCAL_RENDER_PNG_DATA_URL,
        altText: 'Contextual render for Study Lumen',
      },
    },
  ],
} as const satisfies FrontierEvaluatorViewStateV1;
