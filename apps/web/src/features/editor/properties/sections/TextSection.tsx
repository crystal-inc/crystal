import { useSceneStore } from '@/store/scene';
import { Section } from '@repo/ui-kit/layout/Section';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { Select } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { PropertyGrid, PropertyStack } from '@repo/ui-kit/layout/PropertyGrid';
import { AlignLeft, AlignCenter, AlignRight } from 'lucide-react';
import type { SectionProps } from './NodeProperties';
import type { TextProperties } from '@/types/nodes/properties';

const WEIGHT_OPTIONS = [
  { value: '100', label: 'Thin' },
  { value: '200', label: 'Extra Light' },
  { value: '300', label: 'Light' },
  { value: '400', label: 'Regular' },
  { value: '500', label: 'Medium' },
  { value: '600', label: 'Semi Bold' },
  { value: '700', label: 'Bold' },
  { value: '800', label: 'Extra Bold' },
  { value: '900', label: 'Black' },
];

const TEXT_ALIGN = [
  { value: 'left' as const, icon: AlignLeft },
  { value: 'center' as const, icon: AlignCenter },
  { value: 'right' as const, icon: AlignRight },
];

const VERTICAL_ALIGN = ['top', 'center', 'bottom'] as const;

export default function TextSection({ node }: SectionProps) {
  const updateProperties = useSceneStore((s) => s.updateProperties);
  const props = node.properties as TextProperties;
  const update = (partial: Partial<TextProperties>) => updateProperties(node.id, partial);

  return (
    <Section label="Text">
      <PropertyStack>
        <InputRow>
          <input
            type="text"
            value={props.fontFamily}
            onChange={(e) => update({ fontFamily: e.target.value })}
            className="flex-1 min-w-0 text-[11px] text-foreground-secondary bg-transparent border-none focus:outline-none"
          />
        </InputRow>
        <PropertyGrid>
          <ScrubInput label="Size" value={props.fontSize} onChange={(v) => update({ fontSize: v })} min={1} />
          <Select
            value={String(props.fontWeight)}
            onChange={(v) => update({ fontWeight: Number(v) })}
            options={WEIGHT_OPTIONS}
          />
        </PropertyGrid>
        <InputRow>
          <input
            type="text"
            value={props.lineHeight === 'auto' ? 'auto' : props.lineHeight}
            onChange={(e) => {
              const v = e.target.value;
              update({ lineHeight: v === 'auto' ? 'auto' : Math.max(0, Number(v)) || 'auto' });
            }}
            placeholder="Line height"
            className="flex-1 min-w-0 text-[11px] text-foreground-secondary bg-transparent border-none focus:outline-none"
          />
        </InputRow>
        <div className="flex gap-2 pt-1">
          <div className="flex gap-0.5">
            {TEXT_ALIGN.map(({ value, icon }) => (
              <IconButton
                key={value}
                icon={icon}
                size={14}
                onClick={() => update({ textAlign: value })}
                active={props.textAlign === value}
                className={`!w-7 !h-7 !rounded ${
                  props.textAlign === value ? '' : '!text-foreground-muted hover:!text-foreground'
                }`}
              />
            ))}
          </div>
          <div className="flex gap-0.5">
            {VERTICAL_ALIGN.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => update({ verticalAlign: value })}
                className={`h-7 px-1.5 flex items-center justify-center rounded text-[10px] cursor-pointer transition-colors ${
                  props.verticalAlign === value ? 'bg-primary/10 text-primary' : 'text-foreground-muted hover:text-foreground'
                }`}
                style={props.verticalAlign !== value ? { background: 'var(--panel-input-bg)' } : undefined}
              >
                {value.charAt(0).toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </PropertyStack>
    </Section>
  );
}
