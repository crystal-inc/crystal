import type { JSX } from 'react';

export type CrystalLensState = 'agent-active';

type CrystalLensProps = {
  className?: string;
  displacementText?: readonly string[];
  state: CrystalLensState;
};

export function CrystalLens({
  className,
  displacementText,
  state,
}: CrystalLensProps): JSX.Element {
  return (
    <div
      aria-hidden="true"
      className={className}
      data-agent-state={state}
      data-lens-phase="separate-resolve"
      data-visual="crystal-lens"
    >
      <span data-lens-layer="core" />
      <span data-lens-layer="cyan" />
      <span data-lens-layer="violet" />
      {displacementText ? (
        <span data-lens-layer="displacement">
          {displacementText.map((line) => (
            <span data-lens-copy-line key={line}>
              {line}{' '}
            </span>
          ))}
        </span>
      ) : null}
    </div>
  );
}
