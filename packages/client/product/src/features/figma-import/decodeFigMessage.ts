/**
 * Decode the design chunk of a `.fig` file by the schema it carries.
 *
 * A large file decodes into tens of millions of values, and most of them are
 * not the importer's: the place of every letter, prototype links, or the same
 * few layer ids over and over. Here they are read past, or shared.
 */
import {
  ByteBuffer,
  compileSchema,
  decodeBinarySchema,
  type Definition,
  type Field,
  type Schema,
} from 'kiwi-schema';
import { RESOLVED_FIELDS } from './instanceChanges';
import type {
  FigmaBlob,
  FigmaGUID,
  FigmaGUIDPath,
  FigmaNodeChange,
  FigmaPathGeometry,
} from './parseFigFile';

/** Fields of a layer that nothing in the importer reads. */
const UNREAD_FIELDS: ReadonlySet<string> = new Set([
  'ancestorPathBeforeDeletion',
  'derivedTextData',
  'editInfo',
  'pluginData',
  'pluginRelaunchData',
  'prototypeInteractions',
  'variableConsumptionMap',
  'variableDataValues',
  'variableModeBySetMap',
  'variantPropSpecs',
]);

/** All that is read of the layout Figma resolved for a layer of an instance. */
const RESOLVED_LAYER_FIELDS: ReadonlySet<string> = new Set([
  'guidPath',
  ...RESOLVED_FIELDS,
]);

const utf8 = new TextDecoder('utf-8', { ignoreBOM: true });

/** Reads a string in one piece. The library joins it letter by letter, and
 *  Safari's engine keeps every step of that for as long as the string lives. */
class FigBuffer extends ByteBuffer {
  #text = new Uint8Array(256);

  override readString(): string {
    let length = 0;
    for (let byte = this.readByte(); byte !== 0; byte = this.readByte()) {
      if (length === this.#text.length) {
        const longer = new Uint8Array(length * 2);
        longer.set(this.#text);
        this.#text = longer;
      }
      this.#text[length++] = byte;
    }
    return utf8.decode(this.#text.subarray(0, length));
  }
}

type Decode<Value> = (data: ByteBuffer) => Value;

interface FigSchema {
  decodeMessage: Decode<{
    nodeChanges?: FigmaNodeChange[];
    blobs?: FigmaBlob[];
  }>;
  decodeGUID?: Decode<FigmaGUID>;
  decodeGUIDPath?: Decode<FigmaGUIDPath>;
  decodePath?: Decode<FigmaPathGeometry>;
}

/** One object for every value with the same parts, in this order. */
class Shared<Value> {
  readonly #root: SharedStep<Value> = {};

  get(value: Value, parts: readonly unknown[]): Value {
    let step = this.#root;
    for (const part of parts) {
      step.next ??= new Map();
      let next = step.next.get(part);
      if (!next) step.next.set(part, (next = {}));
      step = next;
    }
    return (step.value ??= value);
  }
}

interface SharedStep<Value> {
  value?: Value;
  next?: Map<unknown, SharedStep<Value>>;
}

function share<Value>(
  decode: Decode<Value> | undefined,
  partsOf: (value: Value) => readonly unknown[],
): Decode<Value> | undefined {
  if (!decode) return undefined;
  const shared = new Shared<Value>();
  return (data) => {
    const value = decode(data);
    return shared.get(value, partsOf(value));
  };
}

/** Layer ids, paths of layers and references to contours repeat with every
 *  instance of a component. */
function shareRepeated(schema: FigSchema): void {
  schema.decodeGUID = share(
    schema.decodeGUID?.bind(schema),
    ({ sessionID, localID }) => [sessionID, localID],
  );
  schema.decodeGUIDPath = share(
    schema.decodeGUIDPath?.bind(schema),
    ({ guids }) => guids ?? [],
  );
  schema.decodePath = share(schema.decodePath?.bind(schema), (path) => [
    path.commandsBlob,
    path.windingRule,
    path.styleID,
  ]);
}

/** A field that is not kept is marked deprecated: it is read past. */
function keepOnly(
  fields: readonly Field[],
  isKept: (field: Field) => boolean,
): Field[] {
  return fields.map((field) => ({ ...field, isDeprecated: !isKept(field) }));
}

/**
 * An instance has an entry for each layer it shows, and each is a whole layer to
 * the schema. Safari's engine sizes an object by the fields its code can set, so
 * the few that are read get a type of their own: 64 bytes instead of 512.
 */
function keepWhatIsRead({ definitions }: Schema): void {
  const layer = definitions.find(({ name }) => name === 'NodeChange');
  if (!layer) return;
  const resolved: Definition = {
    ...layer,
    name: 'ResolvedLayer',
    fields: keepOnly(layer.fields, ({ name }) =>
      RESOLVED_LAYER_FIELDS.has(name),
    ),
  };
  definitions.push(resolved);
  layer.fields = keepOnly(layer.fields, ({ name }) => !UNREAD_FIELDS.has(name));
  for (const field of layer.fields)
    if (field.name === 'derivedSymbolData') field.type = resolved.name;
}

export function decodeFigMessage(
  schemaBytes: Uint8Array,
  designBytes: Uint8Array,
): { nodeChanges: FigmaNodeChange[]; blobs: FigmaBlob[] } {
  const definitions = decodeBinarySchema(schemaBytes);
  keepWhatIsRead(definitions);
  const schema = compileSchema(definitions) as FigSchema;
  shareRepeated(schema);
  const { nodeChanges, blobs } = schema.decodeMessage(
    new FigBuffer(designBytes),
  );
  return { nodeChanges: nodeChanges ?? [], blobs: blobs ?? [] };
}
