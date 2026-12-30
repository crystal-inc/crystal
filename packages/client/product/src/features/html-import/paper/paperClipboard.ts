/**
 * What Paper's Copy (⌘C) puts on the clipboard: the copied layers as data, with their names, the
 * values of the tokens they use and the source of their components. It is Paper's own format,
 * undocumented, so every part is read as optional and only what is recognised is used.
 */
import { z } from 'zod';
import { HtmlImportError } from '../HtmlImportError';

const MARKER = '<paper-paste-start';

const Values = z.record(z.string(), z.unknown());

/** A record without the entries that do not read as `entry`: one odd part loses nothing else. */
const readable = <T>(entry: z.ZodType<T>) =>
  Values.catch({}).transform((values): Record<string, T> => {
    const read: Record<string, T> = {};
    for (const [key, value] of Object.entries(values)) {
      const known = entry.safeParse(value);
      if (known.success) read[key] = known.data;
    }
    return read;
  });
/** The ids in a list, whatever else it holds. */
const Ids = z
  .array(z.unknown())
  .transform((ids) => ids.filter((id) => typeof id === 'string'));

const PaperRef = z.looseObject({
  id: z.string(),
  props: Values.catch({}),
  overrides: readable(Values),
  imageIds: Values.catch({}),
});

const PaperNode = z.looseObject({
  label: z.string().catch(''),
  labelIsModified: z.boolean().catch(false),
  component: z.string().catch('Frame'),
  tag: z.string().optional().catch(undefined),
  isVisible: z.boolean().catch(true),
  styles: Values.catch({}),
  styleMeta: Values.catch({}),
  props: Values.catch({}),
  /** A shader's colours. */
  propMeta: Values.catch({}),
  /** A text's paragraphs, by id: `[order, runs]`. */
  b: Values.optional().catch(undefined),
  /** The component this layer is an instance of. */
  ref: PaperRef.optional().catch(undefined),
  svgNonRenderedElements: z.array(z.unknown()).catch([]),
  tempHeight: z.number().optional().catch(undefined),
});

const PaperClipboardSchema = z.looseObject({
  fileId: z.string().catch(''),
  topLevelNodeIds: Ids.refine((ids) => ids.length > 0),
  nodes: readable(PaperNode),
  parentToChildrenIndex: readable(Ids),
  images: readable(z.looseObject({ extension: z.string() })),
  positions: readable(z.tuple([z.number(), z.number()])),
  /** The prop of its instance a layer fills. */
  slots: readable(z.string()),
  components: readable(
    z.looseObject({
      name: z.string().catch('Component'),
      source: z.string(),
      bindings: z
        .looseObject({ tokens: readable(z.string()) })
        .catch({ tokens: {} }),
    }),
  ),
  tokens: readable(
    z.looseObject({ name: z.string(), type: z.string(), value: z.unknown() }),
  ),
});

export type PaperClipboard = z.infer<typeof PaperClipboardSchema>;
export type PaperNode = z.infer<typeof PaperNode>;

/** Whether clipboard HTML holds layers copied in Paper. */
export function isPaperClipboard(html: string): boolean {
  return html.includes(MARKER);
}

export function parsePaperClipboard(html: string): PaperClipboard {
  const marked = html.slice(Math.max(0, html.indexOf(MARKER)));
  const start = marked.indexOf('{');
  // The data stands unescaped in an attribute, up to the element's own end.
  const end = marked.lastIndexOf('}', marked.indexOf('</paper-paste-start'));
  try {
    return PaperClipboardSchema.parse(
      JSON.parse(marked.slice(start, end + 1)) as unknown,
    );
  } catch (error) {
    throw new HtmlImportError('paper-unreadable', String(error), {
      cause: error,
    });
  }
}

/** The names of the copied frames, as Paper's layer list shows them. */
export function paperClipboardNames(html: string): string[] {
  const { topLevelNodeIds, nodes } = parsePaperClipboard(html);
  return topLevelNodeIds.flatMap((id) => nodes[id]?.label || []);
}
