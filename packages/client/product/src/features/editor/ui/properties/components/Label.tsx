import type { AriaAttributes, ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

interface PropertiesLabelProps extends AriaAttributes {
  children: ReactNode;
  className?: string;
  htmlFor?: string;
}

/** Quiet field label shared across inspector controls, below section headings. */
export function PropertiesLabel({
  children,
  className,
  htmlFor,
  ...ariaAttributes
}: PropertiesLabelProps) {
  const classes = cn('text-property-label text-app-label-muted', className);
  return htmlFor ? (
    <label className={classes} htmlFor={htmlFor} {...ariaAttributes}>
      {children}
    </label>
  ) : (
    <span className={classes} {...ariaAttributes}>
      {children}
    </span>
  );
}
