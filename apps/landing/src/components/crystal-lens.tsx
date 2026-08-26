import type { JSX } from 'react';

type CrystalLensProps = {
  className?: string;
};

export function CrystalLens({ className }: CrystalLensProps): JSX.Element {
  return (
    <div
      aria-hidden="true"
      className={className}
      data-visual="crystal-lens"
    >
      <span data-lens-layer="core" />
      <span data-lens-layer="cyan" />
      <span data-lens-layer="violet" />
    </div>
  );
}
