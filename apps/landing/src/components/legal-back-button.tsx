'use client';

import { useRouter } from 'next/navigation';
import type { JSX } from 'react';

export function LegalBackButton({
  className,
}: Readonly<{ className?: string }>): JSX.Element {
  const router = useRouter();

  return (
    <button className={className} onClick={() => router.back()} type='button'>
      <span aria-hidden='true'>←</span>
      <span>Go back</span>
    </button>
  );
}
