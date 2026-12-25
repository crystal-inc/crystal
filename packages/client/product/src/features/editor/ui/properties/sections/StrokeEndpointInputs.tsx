import { ENDPOINT_STYLES } from '@repo/engine/nodes';
import type { ReactNode } from 'react';
import { type SelectNode } from '@repo/ui-kit/inputs/Select';
import { PropertySelect } from '../components/PropertySelect';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { StrokeEndpointIcon, Replace } from '@repo/ui-kit/icons';
import type { useEndpoints } from '../hooks/useEndpoints';
import { PropertyDecisionBoundary } from '../PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '../propertyTargets';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { Properties } from '../index';

const ENDPOINT_OPTIONS: SelectNode[] = [
  { value: 'none', label: 'Square' },
  { value: 'round', label: 'Round' },
  { type: 'separator' },
  { value: 'arrow', label: 'Arrow' },
];

interface StrokeEndpointProps {
  selection: PropertyPanelSelection;
  endpoints: ReturnType<typeof useEndpoints>;
}

/** How an open path starts and ends, side by side. */
export function StrokeEndpointInputs({
  selection,
  endpoints: { exists, start, end, setStart, setEnd },
}: StrokeEndpointProps) {
  if (!exists) return null;
  return (
    <EndpointsBoundary selection={selection}>
      <Properties.Grid>
        <EndpointSelect side='start' value={start} onChange={setStart} />
        <EndpointSelect side='end' value={end} onChange={setEnd} />
      </Properties.Grid>
    </EndpointsBoundary>
  );
}

/** Gives the start the end's shape and the end the start's, once they differ. */
export function SwapEndpointsButton({
  selection,
  endpoints: { exists, canSwap, swap },
}: StrokeEndpointProps) {
  if (!exists || !canSwap) return null;
  return (
    <EndpointsBoundary selection={selection}>
      <IconButton
        icon={Replace}
        variant='compact'
        size={14}
        tooltip='Swap endpoints'
        tooltipSize='compact'
        ariaLabel='Swap endpoints'
        onClick={swap}
      />
    </EndpointsBoundary>
  );
}

function EndpointSelect({
  side,
  value,
  onChange,
}: {
  side: 'start' | 'end';
  value: StrokeEndpointProps['endpoints']['start'];
  onChange: StrokeEndpointProps['endpoints']['setStart'];
}) {
  const shared = typeof value === 'string';
  return (
    <PropertySelect
      aria-label={side === 'start' ? 'Start point' : 'End point'}
      leadingIcon={<StrokeEndpointIcon end={side} />}
      value={shared ? value : ''}
      placeholder={shared ? 'Select' : 'Mixed'}
      className='w-full min-w-0'
      onChange={(next) => {
        const style = ENDPOINT_STYLES.find((candidate) => candidate === next);
        if (style !== undefined) onChange(style);
      }}
      options={ENDPOINT_OPTIONS}
    />
  );
}

/** Both ends are edited together, so both have to be editable. */
function EndpointsBoundary({
  selection,
  children,
}: {
  selection: PropertyPanelSelection;
  children: ReactNode;
}) {
  return (
    <PropertyDecisionBoundary
      availability={selection.property(PROPERTY_TARGET.endpoints.start)}
    >
      <PropertyDecisionBoundary
        availability={selection.property(PROPERTY_TARGET.endpoints.end)}
      >
        {children}
      </PropertyDecisionBoundary>
    </PropertyDecisionBoundary>
  );
}
