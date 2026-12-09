import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useState } from 'react';
import {
  useAggregatedBehavior,
  useBehaviorEntries,
  useBehaviorRewrite,
} from '@/features/editor/core/hooks';
import { Properties } from '../index';
import { PropertyDecisionBoundary } from '../PropertyDecisionBoundary';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { PROPERTY_TARGET } from '../propertyTargets';
import { BehaviorEntryRow } from './BehaviorEntryRow';
import { BehaviorAggregateRow } from './BehaviorAggregateRow';

/**
 * Behavior: a layer's own entries, editable, then everything its descendants
 * carry, aggregated like Selection colors. A multi-selection lists only the
 * aggregate; an instance lists its component's entries read-only. Look stays
 * in the other sections — behavior never carries colours.
 */
export function BehaviorSection({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const own = useBehaviorEntries(selection);
  const rewrite = useBehaviorRewrite(own.editable ? own.nodeId : undefined);
  // One entry open at a time, like the layers in an Effects list.
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const aggregate = useAggregatedBehavior(selection);
  const ownEntries = own.editable ? own.entries : [];
  const empty =
    !aggregate.pending &&
    ownEntries.length === 0 &&
    aggregate.rows.length === 0;
  const failure = own.failure ?? aggregate.failure;

  return (
    <PropertyDecisionBoundary
      availability={selection.property(PROPERTY_TARGET.behavior)}
    >
      <Properties.Section
        label='Behavior'
        action={
          own.editable ? (
            <SectionAddButton
              label='Add behavior'
              onClick={own.add}
              disabled={!own.canAdd}
            />
          ) : null
        }
      >
        <Properties.Stack>
          {failure && <InlineNotice severity='error'>{failure}</InlineNotice>}
          {own.fromComponent && (
            <Properties.EmptyState>
              Behavior is edited on the component.
            </Properties.EmptyState>
          )}
          {ownEntries.map((entry, index) => (
            <BehaviorEntryRow
              key={entry.id}
              index={index}
              entry={entry}
              expanded={expandedId === entry.id}
              warning={own.warnings.get(entry.id)}
              targetFrames={own.targetFrames}
              rewrite={{
                status: rewrite.status(entry.id),
                available: rewrite.available,
              }}
              onToggleExpanded={() =>
                setExpandedId((open) => (open === entry.id ? null : entry.id))
              }
              onUpdate={(patch) => own.update(entry.id, patch)}
              onSetParam={(key, value) => own.setParam(entry.id, key, value)}
              onRewrite={(description) =>
                rewrite.rewrite(entry.id, description)
              }
              onRemove={() => own.remove(entry.id)}
            />
          ))}
          {aggregate.rows.map((row) => (
            <BehaviorAggregateRow
              key={row.key}
              row={row}
              onSelect={() => aggregate.select(row)}
              onRemove={
                aggregate.pending ? undefined : () => aggregate.removeOwned(row)
              }
            />
          ))}
          {empty && <Properties.EmptyState>—</Properties.EmptyState>}
        </Properties.Stack>
      </Properties.Section>
    </PropertyDecisionBoundary>
  );
}
