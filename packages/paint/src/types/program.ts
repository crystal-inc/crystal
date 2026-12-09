export type ProgramRole = 'fill' | 'effect';
export type ProgramInputType =
  | 'number'
  | 'color'
  | 'toggle'
  | 'choice'
  | 'point';
export type ProgramInputUnit = 'px' | '%' | 'deg' | 's' | 'ms' | '';

export interface ProgramInputSpec {
  /** SkSL uniform name, /^[A-Za-z_][A-Za-z0-9_]{0,31}$/ */
  name: string;
  /** Designer-facing, 1..60 chars. */
  label: string;
  type: ProgramInputType;
  /** ≤ 200 chars. */
  description?: string;
  /** ≤ 40 chars. */
  group?: string;
  /** number only (min/max required). */
  min?: number;
  max?: number;
  step?: number;
  unit?: ProgramInputUnit;
  /** choice only, 1..12. */
  options?: readonly { label: string; value: number }[];
  /**
   * number/choice → number; toggle → boolean; point → [x, y] in 0..1 of the
   * layer; color → straight RGBA 0..1.
   */
  default:
    | number
    | boolean
    | readonly [number, number]
    | readonly [number, number, number, number];
}

export interface ProgramPass {
  /** SkSL, ≤ 16 KiB UTF-8. */
  source: string;
  /** (0, 1]. */
  resolutionScale: number;
}

export interface ProgramDefinition {
  id: string;
  /** Designer-facing, 1..60 chars. */
  name: string;
  role: ProgramRole;
  /** SkSL, ≤ 16 KiB UTF-8. */
  source: string;
  /** 0..16, unique names. */
  inputs: readonly ProgramInputSpec[];
  /** Fill only. */
  pass?: ProgramPass;
  /** Effect only: layer units the output may reach outside the box, 0..512. */
  bleed?: number;
}

export type ProgramInputValue = number | boolean | readonly number[];

export interface ProgramPaint {
  type: 'program';
  programId: string;
  /** Missing names → spec default. */
  inputs: Readonly<Record<string, ProgramInputValue>>;
}

export interface ProgramEffect {
  type: 'program';
  programId: string;
  inputs: Readonly<Record<string, ProgramInputValue>>;
  visible: boolean;
  referenceId?: string;
}

export const PROGRAM_LIMITS = {
  /** A program id is a document entity id: 1..256 characters, as `@repo/document-ops` bounds them. */
  idLength: 256,
  sourceBytes: 16_384,
  inputs: 16,
  choiceOptions: 12,
  bleed: 512,
  stateSide: 2048,
} as const;
