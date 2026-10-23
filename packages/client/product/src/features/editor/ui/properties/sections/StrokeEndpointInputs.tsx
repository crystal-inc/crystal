import { ENDPOINT_STYLES } from '@repo/engine/nodes';
import { Select } from '@repo/ui-kit/inputs/Select';
import { useEndpoints } from '../hooks/useEndpoints';
import { Properties } from '../index';
import { PropertyDecisionBoundary } from '../PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '../propertyTargets';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';

const ENDPOINT_OPTIONS = [
  { value: 'none', label: 'Square' },
  { value: 'round', label: 'Round' },
  { value: 'arrow', label: 'Arrow' },
  { value: 'circle', label: 'Circle' },
];

export function StrokeEndpointInputs({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const { exists, start, end, setStart, setEnd } = useEndpoints(
    selection.targets,
  );
  if (!exists) return null;
  const fields = [
    { key: 'start', label: 'Start point', value: start, set: setStart },
    { key: 'end', label: 'End point', value: end, set: setEnd },
  ] as const;
  return (
    <Properties.Field>
      <Properties.Grid>
        {fields.map((field) => (
          <PropertyDecisionBoundary
            key={field.key}
            availability={selection.property(
              PROPERTY_TARGET.endpoints[field.key],
            )}
          >
            <Properties.Stack gap='1'>
              <Properties.Label>{field.label}</Properties.Label>
              <Select
                aria-label={field.label}
                value={typeof field.value === 'string' ? field.value : ''}
                placeholder='Mixed'
                onChange={(value) => {
                  const style = ENDPOINT_STYLES.find(
                    (candidate) => candidate === value,
                  );
                  if (style !== undefined) field.set(style);
                }}
                options={ENDPOINT_OPTIONS}
              />
            </Properties.Stack>
          </PropertyDecisionBoundary>
        ))}
      </Properties.Grid>
    </Properties.Field>
  );
}
