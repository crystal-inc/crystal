import { useLayerLocation } from '../core/useLayerLocation';
import { LayerSourceLocation } from './LayerSourceLocation';
import { Properties } from '@/features/editor/ui/properties/index';
import { useLayerSource, type SourceReach } from '../core/useLayerSource';
import { attributeName } from './attributeText';

const REACH: Record<SourceReach, { label: string; hint: string }> = {
  constant: {
    label: 'Constant',
    hint: 'Change it here and the code changes that line.',
  },
  token: {
    label: 'Token',
    hint: 'A named constant: changing it changes every use.',
  },
  shared: {
    label: 'Shared',
    hint: 'The same value decides other layers; changing only this one needs a change in the code’s structure.',
  },
  layout: {
    label: 'Layout',
    hint: 'The code’s layout computes it; no constant decides it.',
  },
};

/**
 * Where a selected layer comes from in the code: for every attribute, the
 * line that decides it and how far a change reaches — so a designer sees
 * before editing what changes the code at once and what needs code work.
 */
export function CodeSourceSection({ nodeId }: { nodeId: string | null }) {
  const source = useLayerSource(nodeId);
  const location = useLayerLocation(nodeId);
  if (!location && !source?.sources.length) return null;
  return (
    <Properties.Section label='Code' defaultOpen>
      {location ? (
        <LayerSourceLocation
          key={JSON.stringify(location)}
          location={location}
        />
      ) : null}
      {source?.sources.length ? (
        <ul
          className='flex flex-col gap-1'
          aria-label='Where this layer comes from in the code'
        >
          {source.sources.map((s) => (
            <li
              key={s.attr}
              className='flex items-baseline gap-2 text-label'
              title={REACH[s.reach].hint}
            >
              <span className='w-24 shrink-0 text-foreground-secondary'>
                {attributeName(s.attr)}
              </span>
              <span className='min-w-0 flex-1 truncate font-mono text-[11px] text-foreground'>
                {s.token ? `{${s.token}} ` : ''}
                {s.where ?? 'layout'}
                {s.raw ? ` · ${s.raw}` : ''}
              </span>
              <span
                className='shrink-0 rounded px-1 text-[10px] text-foreground-muted'
                data-reach={s.reach}
              >
                {REACH[s.reach].label}
                {s.reach === 'shared' ? ` ×${s.alsoDecides + 1}` : ''}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </Properties.Section>
  );
}
