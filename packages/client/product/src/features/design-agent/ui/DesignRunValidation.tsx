import { DESIGN_RUN_UNKNOWN_REVIEW_FACT_TEXT } from './reviewArtifactState';
import type { DesignRunValidationItemV2 } from './types';

export interface DesignRunValidationProps {
  items: readonly DesignRunValidationItemV2[] | undefined;
}

export function DesignRunValidation({ items }: DesignRunValidationProps) {
  if (items === undefined) {
    return <UnknownReviewFact />;
  }
  if (items.length === 0) {
    return <p className='text-foreground-secondary'>No constructs reported.</p>;
  }

  return (
    <ul className='space-y-1'>
      {items.map((item) => (
        <li key={item.construct} className='rounded bg-app-control px-2 py-1'>
          <span className='font-medium'>{item.construct}</span>{' '}
          <span data-validation-status={item.status}>{item.status}</span>
          <div className='text-foreground-secondary'>{item.detail}</div>
        </li>
      ))}
    </ul>
  );
}

export function UnknownReviewFact() {
  return (
    <span className='text-foreground-secondary'>
      {DESIGN_RUN_UNKNOWN_REVIEW_FACT_TEXT}
    </span>
  );
}
