import type { JSX } from 'react';

type CrystalMarkProps = {
  className?: string;
};

export function CrystalMark({ className }: CrystalMarkProps): JSX.Element {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="currentColor"
      focusable="false"
      viewBox="0 0 64 64"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M8 25.4C8 15.2 15.9 8 26.8 8h7.7C46.9 8 55 16.4 55 28.4v6.1C55 47.1 46.6 56 34 56h-7.5C15.4 56 8 48.5 8 37.3V25.4Z" />
      <circle cx="55" cy="9" r="5" />
    </svg>
  );
}
