import { type JSX } from 'react';

interface PanelProps {
  children: React.ReactNode;
  className?: string;
}

export function Panel({ children, className = '' }: PanelProps): JSX.Element {
  return (
    <div
      className={`bg-surface border border-border rounded-xl p-4 ${className}`}
      style={{
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
        boxShadow: '0 4px 24px rgba(99, 165, 255, 0.10)',
      }}
    >
      {children}
    </div>
  );
}
