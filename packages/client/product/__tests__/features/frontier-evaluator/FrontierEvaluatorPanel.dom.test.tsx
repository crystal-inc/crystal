import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FrontierEvaluatorPanel } from '@/features/frontier-evaluator/FrontierEvaluatorPanel';
import type {
  BlindedCandidateViewV1,
  FrontierEvaluatorViewStateV1,
} from '@/features/frontier-evaluator/contracts';

const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL9JwAAAABJRU5ErkJggg==';

const confidentialCandidate = {
  blindLabel: 'Study Cedar',
  floor: { kind: 'not-evaluated' },
  canonical: {
    kind: 'image',
    dataUrl: PNG_DATA_URL,
    altText: 'Canonical render for Study Cedar',
  },
  contextual: {
    kind: 'broken',
    altText: 'Contextual render for Study Cedar',
  },
  directionId: 'secret-direction-id',
  provider: 'secret-provider',
  model: 'secret-model',
  generationPath: 'secret-generation-path',
  rank: 'secret-rank',
  recommendation: 'secret-recommendation',
} satisfies BlindedCandidateViewV1 & Record<string, unknown>;

const readyState = {
  kind: 'ready',
  candidates: [
    confidentialCandidate,
    {
      blindLabel: 'Study Lumen',
      floor: { kind: 'not-evaluated' },
      canonical: {
        kind: 'image',
        dataUrl: PNG_DATA_URL,
        altText: 'Canonical render for Study Lumen',
      },
      contextual: null,
    },
  ],
} as const satisfies FrontierEvaluatorViewStateV1;

const recoveredReadyState = {
  kind: 'ready',
  candidates: [
    {
      ...confidentialCandidate,
      canonical: {
        ...confidentialCandidate.canonical,
        dataUrl: `${PNG_DATA_URL}#replacement`,
      },
    },
    readyState.candidates[1],
  ],
} as const satisfies FrontierEvaluatorViewStateV1;

afterEach(() => cleanup());

describe('FrontierEvaluatorPanel', () => {
  it('renders blinded studies without serializing confidential extension fields', () => {
    const { container } = render(<FrontierEvaluatorPanel state={readyState} />);

    expect(
      screen.getByRole('main', { name: 'Frontier blinded evaluator' }),
    ).toBeTruthy();
    expect(screen.getAllByText('Unqualified · not evaluated')).toHaveLength(2);
    expect(
      screen.getByRole('img', { name: 'Canonical render for Study Cedar' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('img', {
        name: 'Contextual render for Study Cedar: artifact unavailable',
      }),
    ).toBeTruthy();
    expect(screen.getByText('Contextual render unavailable')).toBeTruthy();
    expect(container.textContent).not.toContain('secret-direction-id');
    expect(container.textContent).not.toContain('secret-provider');
    expect(container.textContent).not.toContain('secret-model');
    expect(container.textContent).not.toContain('secret-generation-path');
    expect(container.textContent).not.toContain('secret-rank');
    expect(container.textContent).not.toContain('secret-recommendation');
  });

  it('does not expose a mutation surface', () => {
    const { container } = render(<FrontierEvaluatorPanel state={readyState} />);

    expect(
      container.querySelector('button, a, form, input, select, textarea'),
    ).toBeNull();
    expect(container.textContent).not.toMatch(
      /\b(?:accept|approve|commit|place|save|select|winner|recommended|rank|score)\b/i,
    );
  });

  it('announces loading', () => {
    render(<FrontierEvaluatorPanel state={{ kind: 'loading' }} />);

    expect(screen.getByRole('status').textContent).toContain(
      'Loading blinded candidate renders…',
    );
  });

  it('announces an empty collection', () => {
    render(<FrontierEvaluatorPanel state={{ kind: 'empty' }} />);

    expect(screen.getByRole('status').textContent).toContain(
      'No blinded candidate renders are available.',
    );
  });

  it('announces a loading failure', () => {
    render(
      <FrontierEvaluatorPanel
        state={{ kind: 'error', message: 'fixture unavailable' }}
      />,
    );

    expect(screen.getByRole('alert').textContent).toContain(
      'Blinded candidate renders could not be loaded: fixture unavailable',
    );
    expect(screen.getByRole('alert').className).toContain('border-border');
    expect(screen.getByRole('alert').className).toContain('bg-surface-hover');
    expect(screen.getByRole('alert').className).toContain(
      'text-foreground-secondary',
    );
  });

  it('replaces a failed image artifact with an accessible fallback', () => {
    render(<FrontierEvaluatorPanel state={readyState} />);

    const image = screen.getByRole('img', {
      name: 'Canonical render for Study Cedar',
    });
    fireEvent.error(image);

    expect(
      screen.getByRole('img', {
        name: 'Canonical render for Study Cedar: artifact unavailable',
      }),
    ).toBeTruthy();
  });

  it('retries a replacement artifact after a prior image error', () => {
    const { rerender } = render(<FrontierEvaluatorPanel state={readyState} />);

    fireEvent.error(
      screen.getByRole('img', { name: 'Canonical render for Study Cedar' }),
    );
    expect(
      screen.getByRole('img', {
        name: 'Canonical render for Study Cedar: artifact unavailable',
      }),
    ).toBeTruthy();

    rerender(<FrontierEvaluatorPanel state={recoveredReadyState} />);

    expect(
      screen.getByRole('img', { name: 'Canonical render for Study Cedar' }),
    ).toBeTruthy();
  });
});
