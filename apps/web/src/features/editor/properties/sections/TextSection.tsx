import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { Section } from '@repo/ui-kit/layout/Section';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { Select } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { PropertyGrid, PropertyStack } from '@repo/ui-kit/layout/PropertyGrid';
import { AlignLeft, AlignCenter, AlignRight } from 'lucide-react';
import type { SectionProps } from './NodeProperties';
import type { TextComponent } from '@repo/engine/nodes';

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

export default function TextSection({ nodeId }: SectionProps) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const text = useSceneStore((s) => s.getNode(nodeId)?.components.text);
  if (!text) return null;
  const update = (partial: Partial<TextComponent>) => updateComponent(nodeId, 'text', partial);

  return (
    <Section label="Text">
      <PropertyStack>
        <InputRow>
          <input
            type="text"
            value={text.fontFamily}
            onChange={(e) => update({ fontFamily: e.target.value })}
            className="flex-1 min-w-0 text-[11px] text-foreground-secondary bg-transparent border-none focus:outline-none"
          />
        </InputRow>
        <PropertyGrid>
          <ScrubInput label="Size" value={text.fontSize} onChange={(v) => update({ fontSize: v })} min={1} />
          <Select
            value={String(text.fontWeight)}
            onChange={(v) => update({ fontWeight: Number(v) })}
            options={WEIGHT_OPTIONS}
          />
        </PropertyGrid>
        <InputRow>
          <input
            type="text"
            value={text.lineHeight === 'auto' ? 'auto' : text.lineHeight}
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
                active={text.textAlign === value}
                className={`!w-7 !h-7 !rounded ${
                  text.textAlign === value ? '' : '!text-foreground-muted hover:!text-foreground'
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
                  text.verticalAlign === value ? 'bg-primary/10 text-primary' : 'text-foreground-muted hover:text-foreground'
                }`}
                style={text.verticalAlign !== value ? { background: 'var(--panel-input-bg)' } : undefined}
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
