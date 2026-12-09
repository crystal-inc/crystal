import type { InputHTMLAttributes, JSX } from 'react';
import { useDraftEditor, type ParseResult } from '../hooks';

const HEX_6 = /^#[0-9a-fA-F]{6}$/;
const HEX_3 = /^#[0-9a-fA-F]{3}$/;

function expandHex3(hex: string): string {
  const [, r, g, b] = hex;
  return `#${r}${r}${g}${g}${b}${b}`;
}

function normalize(raw: string): ParseResult<string> {
  const withHash = raw.startsWith('#') ? raw : `#${raw}`;
  if (HEX_6.test(withHash)) return { ok: true, value: withHash };
  if (HEX_3.test(withHash)) return { ok: true, value: expandHex3(withHash) };
  return { ok: false, error: `Invalid hex: ${raw}` };
}

interface HexInputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'type'
> {
  value: string;
  onChange: (value: string) => void;
  className?: string;
  /**
   * Multi-selection: values diverge across the selection. Renders an empty
   * input with a "Mixed" placeholder. Typing a new hex commits to all
   * selected nodes via `onChange`.
   */
  mixed?: boolean;
}

export function HexInput({
  value,
  onChange,
  className,
  mixed,
  ...rest
}: HexInputProps): JSX.Element {
  const { bindings } = useDraftEditor<string, string>({
    external: mixed ? '' : value,
    parse: normalize,
    onCommit: onChange,
  });

  return (
    <input
      type='text'
      {...rest}
      {...bindings}
      placeholder={mixed ? 'Mixed' : rest.placeholder}
      className={
        className ??
        'flex-1 min-w-0 text-control font-mono text-foreground-secondary bg-transparent border-none focus:outline-none placeholder:text-foreground-muted'
      }
    />
  );
}
