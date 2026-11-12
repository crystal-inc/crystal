import { ENDPOINT_STYLES } from '@repo/engine/nodes';
import { type SelectNode } from '@repo/ui-kit/inputs/Select';
import { PropertySelect } from '../components/PropertySelect';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { StrokeEndpointIcon, Replace } from '@repo/ui-kit/icons';
import type { useEndpoints } from '../hooks/useEndpoints';
import type { SplitFieldRow } from '../components/SplitFields';
import { PropertyDecisionBoundary } from '../PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '../propertyTargets';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';

const ENDPOINT_OPTIONS: SelectNode[] = [
  { value: 'none', label: 'Square' },
  { value: 'round', label: 'Round' },
  { type: 'separator' },
  { value: 'arrow', label: 'Arrow' },
];

export function createStrokeEndpointRow(
  selection: PropertyPanelSelection,
  endpoints: ReturnType<typeof useEndpoints>,
): SplitFieldRow | undefined {
  const { exists, start, end, setStart, setEnd, canSwap, swap } = endpoints;
  if (!exists) return undefined;
  const guard = (children: React.ReactNode) => (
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
  const field = (key: 'start' | 'end') => {
    const value = key === 'start' ? start : end;
    const set = key === 'start' ? setStart : setEnd;
    return guard(
      <PropertySelect
        aria-label={key === 'start' ? 'Start point' : 'End point'}
        leadingIcon={<StrokeEndpointIcon end={key} />}
        value={typeof value === 'string' ? value : ''}
        placeholder={typeof value === 'string' ? 'Select' : 'Mixed'}
        className='w-full min-w-0'
        onChange={(value) => {
          const style = ENDPOINT_STYLES.find(
            (candidate) => candidate === value,
          );
          if (style !== undefined) set(style);
        }}
        options={ENDPOINT_OPTIONS}
      />,
    );
  };
  return {
    id: 'endpoints',
    left: field('start'),
    right: field('end'),
    gutter: (
      <>
        {canSwap ? (
          guard(
            <IconButton
              icon={Replace}
              variant='compact'
              size={14}
              className='size-5'
              tooltip='Swap endpoints'
              ariaLabel='Swap endpoints'
              onClick={swap}
            />,
          )
        ) : (
          <span aria-hidden className='size-5' />
        )}
      </>
    ),
  };
}
