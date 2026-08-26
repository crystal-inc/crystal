import type { JSX } from 'react';

export type CrystalLensState = 'agent-active';

type CrystalLensProps = {
  className?: string;
  state: CrystalLensState;
};

export function CrystalLens({
  className,
  state,
}: CrystalLensProps): JSX.Element {
  return (
    <div
      aria-hidden="true"
      className={className}
      data-agent-state={state}
      data-visual="crystal-lens"
    >
      <span data-lens-layer="core" />
      <span data-lens-layer="cyan" />
      <span data-lens-layer="violet" />
    </div>
  );
}
