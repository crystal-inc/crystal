import { compileSchema, encodeBinarySchema, parseSchema } from 'kiwi-schema';

/**
 * A small `.fig` file in the current binary format: the pinned schema below
 * and one canvas holding a wrapping auto-layout frame of three rectangles.
 */
/**
 * Pinned subset of the schema embedded in OpenFig's real Figma export.
 *
 * Source export: OpenFig-org/openfig-core/test-fixtures/OpenFigs.fig
 * Repository commit: 0d67354fcd6d14c37b89c42f55330faf0a79e1ce
 * Blob SHA: f69b431cc76768d255b5034468304cb9b7bc78f4
 *
 * Keeping the original field tags and enum/message shapes is important: in
 * particular, raw `.fig` bounds use `OptionalVector { value: Vector }`, not a
 * direct `{ x, y }` struct.
 */
const CURRENT_LAYOUT_FIXTURE_SCHEMA = `
  struct GUID { uint sessionID; uint localID; }
  struct ParentIndex { GUID guid; string position; }
  struct Vector { float x; float y; }
  message OptionalVector { Vector value = 1; }
  struct Matrix {
    float m00; float m01; float m02;
    float m10; float m11; float m12;
  }
  enum NodeType {
    NONE = 0;
    DOCUMENT = 1;
    CANVAS = 2;
    FRAME = 4;
    RECTANGLE = 10;
  }
  enum StackMode { NONE = 0; HORIZONTAL = 1; VERTICAL = 2; GRID = 3; }
  enum StackAlign { MIN = 0; CENTER = 1; MAX = 2; BASELINE = 3; }
  enum StackJustify {
    MIN = 0;
    CENTER = 1;
    MAX = 2;
    SPACE_EVENLY = 3;
    SPACE_BETWEEN = 4;
  }
  enum StackSize {
    FIXED = 0;
    RESIZE_TO_FIT = 1;
    RESIZE_TO_FIT_WITH_IMPLICIT_SIZE = 2;
  }
  enum StackWrap { NO_WRAP = 0; WRAP = 1; }
  enum StackCounterAlignContent { AUTO = 0; SPACE_BETWEEN = 1; }
  message NodeChange {
    GUID guid = 1;
    ParentIndex parentIndex = 2;
    NodeType type = 3;
    string name = 4;
    Vector size = 5;
    Matrix transform = 6;
    StackMode stackMode = 7;
    float stackSpacing = 8;
    float stackPadding = 9;
    StackSize stackWidth = 10;
    StackSize stackHeight = 11;
    StackSize stackPrimarySizing = 12;
    StackJustify stackPrimaryAlignItems = 13;
    StackAlign stackCounterAlignItems = 14;
    bool stackReverseZIndex = 15;
    bool bordersTakeSpace = 16;
    StackWrap stackWrap = 17;
    float stackCounterSpacing = 18;
    OptionalVector minSize = 19;
    OptionalVector maxSize = 20;
    StackCounterAlignContent stackCounterAlignContent = 21;
    bool borderStrokeWeightsIndependent = 22;
    float borderTopWeight = 23;
    float borderBottomWeight = 24;
    float borderLeftWeight = 25;
    float borderRightWeight = 26;
  }
  message Message { NodeChange[] nodeChanges = 1; }
`;

function figKiwiArchive(chunks: readonly Uint8Array[]): Uint8Array {
  const prelude = new TextEncoder().encode('fig-kiwi');
  const headerLength = prelude.length + 4;
  const length =
    headerLength +
    chunks.reduce((total, chunk) => total + 4 + chunk.length, 0) +
    4;
  const archive = new Uint8Array(length);
  archive.set(prelude);
  const view = new DataView(archive.buffer);
  view.setUint32(prelude.length, 1, true);
  let offset = headerLength;
  for (const chunk of chunks) {
    view.setUint32(offset, chunk.length, true);
    offset += 4;
    archive.set(chunk, offset);
    offset += chunk.length;
  }
  return archive;
}

export function currentLayoutFigArchive(): Uint8Array {
  const schema = parseSchema(CURRENT_LAYOUT_FIXTURE_SCHEMA);
  // kiwi-schema's text parser limits source-level IDs to 21, although its
  // binary decoder/compiler correctly supports the larger IDs found in Figma.
  // Apply the field IDs extracted from the pinned real export before encoding.
  const nodeChange = schema.definitions.find(
    (definition) => definition.name === 'NodeChange',
  )!;
  const actualFieldIds: Readonly<Record<string, number>> = {
    guid: 1,
    parentIndex: 3,
    type: 4,
    name: 5,
    size: 11,
    transform: 12,
    stackMode: 105,
    stackSpacing: 107,
    stackPadding: 109,
    stackWidth: 211,
    stackHeight: 212,
    stackPrimarySizing: 229,
    stackPrimaryAlignItems: 230,
    stackCounterAlignItems: 231,
    stackReverseZIndex: 271,
    bordersTakeSpace: 294,
    stackWrap: 323,
    stackCounterSpacing: 324,
    minSize: 325,
    maxSize: 326,
    stackCounterAlignContent: 343,
    borderStrokeWeightsIndependent: 299,
    borderTopWeight: 295,
    borderBottomWeight: 296,
    borderLeftWeight: 297,
    borderRightWeight: 298,
  };
  for (const field of nodeChange.fields) {
    field.value = actualFieldIds[field.name]!;
  }
  schema.definitions.find(
    (definition) => definition.name === 'Message',
  )!.fields[0]!.value = 4;
  const compiled: { encodeMessage(value: unknown): Uint8Array } =
    compileSchema(schema);
  const identity = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };
  const guid = (localID: number) => ({ sessionID: 1, localID });
  const parent = (localID: number, position: string) => ({
    guid: guid(localID),
    position,
  });
  const data = compiled.encodeMessage({
    nodeChanges: [
      { guid: guid(1), type: 'DOCUMENT', name: 'Document' },
      {
        guid: guid(2),
        parentIndex: parent(1, 'a'),
        type: 'CANVAS',
        name: 'Current Wrap',
      },
      {
        guid: guid(3),
        parentIndex: parent(2, 'a'),
        type: 'FRAME',
        name: 'Wrapped frame',
        size: { x: 100, y: 80 },
        transform: identity,
        stackMode: 'HORIZONTAL',
        stackWrap: 'WRAP',
        stackSpacing: 10,
        stackCounterSpacing: 12,
        stackCounterAlignContent: 'AUTO',
        stackPrimarySizing: 'RESIZE_TO_FIT',
        stackWidth: 'FIXED',
        stackHeight: 'FIXED',
        stackPrimaryAlignItems: 'SPACE_BETWEEN',
        stackCounterAlignItems: 'BASELINE',
        bordersTakeSpace: true,
        borderStrokeWeightsIndependent: true,
        borderTopWeight: 2,
        borderRightWeight: 4,
        borderBottomWeight: 6,
        borderLeftWeight: 8,
        stackReverseZIndex: true,
        stackPadding: 6,
      },
      ...[
        { x: 6, y: 6 },
        { x: 54, y: 6 },
        { x: 6, y: 38 },
      ].map(({ x, y }, index) => ({
        guid: guid(4 + index),
        parentIndex: parent(3, String(index)),
        type: 'RECTANGLE',
        name: `Child ${index + 1}`,
        size: { x: 40, y: 20 },
        transform: { ...identity, m02: x, m12: y },
        ...(index === 0
          ? {
              minSize: { value: { x: 12, y: 3 } },
              maxSize: { value: { x: 60, y: 40 } },
            }
          : {}),
      })),
    ],
  });
  return new Uint8Array(figKiwiArchive([encodeBinarySchema(schema), data]));
}

export function currentLayoutFigFile(): File {
  return new File(
    [new Uint8Array(currentLayoutFigArchive())],
    'current-auto-layout.fig',
  );
}
