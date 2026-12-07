import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { AlertTriangle, Minus, SelectPoint3d } from '@repo/ui-kit/icons';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import type { AggregatedBehaviorRow } from '@/features/editor/core/operations/behavior/collectAggregatedBehavior';
import { Properties } from '../index';
import {
  BEHAVIOR_KIND_LABELS,
  BEHAVIOR_ROW_CLASS,
  BehaviorKindIcon,
  MISSING_NAVIGATE_TARGET_WARNING,
} from './BehaviorEntryRow';

/**
 * One listed behavior owned elsewhere — a descendant, a selected member, a
 * component layer — in the same strip as an own entry, but read-only: it shows
 * who owns it and how many, and jumps to the owners, where it is edited.
 * A broken one keeps its own row and, when not inherited, can be removed here.
 */
export function BehaviorAggregateRow({
  row,
  onSelect,
  onRemove,
}: {
  row: AggregatedBehaviorRow;
  onSelect: () => void;
  onRemove?: () => void;
}) {
  const count = row.owners.length;
  const title = row.title || 'Untitled';
  const first = row.owners[0];
  const ownerName = first?.name ?? '';
  return (
    <Tooltip description={BEHAVIOR_KIND_LABELS[row.kind]} size='compact'>
      <div role='group' aria-label={count > 1 ? `${title} ×${count}` : title}>
        <Properties.Stack gap='1'>
          <Properties.Field
            gutter={
              <>
                <IconButton
                  icon={SelectPoint3d}
                  variant='compact'
                  tooltip='Select behavior owners'
                  ariaLabel={`Select ${title} owners`}
                  onClick={onSelect}
                />
                {row.warning && !row.inherited && (
                  <IconButton
                    icon={Minus}
                    variant='compact'
                    tooltip='Remove broken behavior'
                    ariaLabel={`Remove broken behavior on ${ownerName}`}
                    disabled={!onRemove}
                    onClick={onRemove}
                  />
                )}
              </>
            }
          >
            <div
              className={cn(BEHAVIOR_ROW_CLASS, !row.enabled && 'opacity-50')}
              style={{ background: 'var(--panel-input-bg)' }}
            >
              <BehaviorKindIcon kind={row.kind} />
              <OverflowFadeText className='min-w-0 flex-1 text-label text-foreground'>
                {title}
              </OverflowFadeText>
              <OverflowFadeText className='max-w-[50%] shrink-0 text-caption text-foreground-muted'>
                {ownerName}
                {count > 1 ? ` +${count - 1}` : ''}
              </OverflowFadeText>
              {row.warning && (
                <AlertTriangle
                  size={12}
                  aria-hidden
                  className='shrink-0 text-danger'
                />
              )}
            </div>
          </Properties.Field>
          {row.warning && (
            <Properties.Field>
              <span className='text-caption text-danger'>
                {MISSING_NAVIGATE_TARGET_WARNING}
              </span>
            </Properties.Field>
          )}
        </Properties.Stack>
      </div>
    </Tooltip>
  );
}
