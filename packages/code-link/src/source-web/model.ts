/** Offsets in the original source, in UTF-16 code units. End is exclusive. */
export interface SourceRef {
  readonly file: string;
  readonly start: number;
  readonly end: number;
}

export type StaticValue =
  | string
  | number
  | boolean
  | null
  | readonly StaticValue[]
  | { readonly [key: string]: StaticValue };

/** Template data only. The layout host decides which tags and properties it can display. */
export interface WebNode {
  tag: string;
  attrs?: Record<string, string>;
  children?: WebNode[];
  text?: string;
  source: SourceRef;
  unresolved?: string;
}

export interface WebReadContext {
  file: string;
  text: string;
  exportName: string;
  props: Readonly<Record<string, StaticValue>>;
  slots: WebNode[];
  sources: ReadonlyMap<string, string>;
  resolve(specifier: string): string | undefined;
  render(
    specifier: string,
    exportName: string,
    props: Readonly<Record<string, StaticValue>>,
    slots: WebNode[],
    at: SourceRef,
  ): WebNode[];
  stylesheet(css: string, file: string, scope?: string): void;
  issue(at: SourceRef, message: string): void;
}

export interface WebSourceScreen {
  file: string;
  title: string;
  nodes: WebNode[];
  styles: string[];
}
