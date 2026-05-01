import type { JSX } from 'react';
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

interface HexInputProps {
  value: string;
  onChange: (value: string) => void;
  className?: string;
}

export function HexInput({
  value,
  onChange,
  className,
}: HexInputProps): JSX.Element {
  const { bindings } = useDraftEditor<string, string>({
    external: value,
    parse: normalize,
    onCommit: onChange,
  });

  return (
    <input
      type='text'
      {...bindings}
      className={
        className ??
        'flex-1 min-w-0 text-[11px] font-mono text-foreground-secondary bg-transparent border-none focus:outline-none'
      }
    />
  );
}
