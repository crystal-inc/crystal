import { rgbaToCss, rgbaToHex, type RGBA } from '@repo/paint';
import { Tooltip } from '../overlays/Tooltip';

interface DocumentColorSwatchesProps {
  colors: readonly RGBA[];
  onSelect: (color: RGBA) => void;
}

export function DocumentColorSwatches({
  colors,
  onSelect,
}: DocumentColorSwatchesProps) {
  if (colors.length === 0) return null;

  return (
    <div className='flex flex-col gap-1.5'>
      <span className='text-caption font-medium text-foreground-muted'>
        Document colors
      </span>
      <div className='flex flex-wrap gap-1.5'>
        {colors.map((color) => {
          const hex = rgbaToHex(color).toUpperCase();
          return (
            <Tooltip key={`${hex}:${color.a.toFixed(3)}`} text={hex}>
              <button
                type='button'
                aria-label={`Use ${hex}`}
                className='size-5 cursor-pointer rounded-md ring-1 ring-inset ring-foreground/10 transition-shadow hover:ring-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground'
                style={{ backgroundColor: rgbaToCss(color) }}
                onClick={() => onSelect(color)}
              />
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}
