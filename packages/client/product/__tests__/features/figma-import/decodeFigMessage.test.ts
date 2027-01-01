import { compileSchema, encodeBinarySchema, parseSchema } from 'kiwi-schema';
import { describe, expect, it } from 'vitest';
import { decodeFigMessage } from '@/features/figma-import/decodeFigMessage';

const SCHEMA = `
  struct GUID { uint sessionID; uint localID; }
  message GUIDPath { GUID[] guids = 1; }
  struct Vector { float x; float y; }
  message Path { uint commandsBlob = 1; uint styleID = 2; }
  message Glyph { uint position = 1; }
  message DerivedTextData { Glyph[] glyphs = 1; }
  message SymbolData { GUID symbolID = 1; NodeChange[] symbolOverrides = 2; }
  message NodeChange {
    GUID guid = 1;
    string name = 2;
    Vector size = 3;
    Path[] fillGeometry = 4;
    DerivedTextData derivedTextData = 5;
    SymbolData symbolData = 6;
    NodeChange[] derivedSymbolData = 7;
    GUIDPath guidPath = 8;
    float opacity = 9;
  }
  message Blob { byte[] bytes = 1; }
  message Message { NodeChange[] nodeChanges = 1; Blob[] blobs = 2; }
`;

function decoded(message: unknown) {
  const schema = parseSchema(SCHEMA);
  const compiled = compileSchema(schema) as {
    encodeMessage(value: unknown): Uint8Array;
  };
  return decodeFigMessage(
    encodeBinarySchema(schema),
    compiled.encodeMessage(message),
  );
}

const guid = (localID: number) => ({ sessionID: 7, localID });
const glyphs = { glyphs: [{ position: 3 }] };

describe('decodeFigMessage', () => {
  it('reads a text whatever its letters and its length', () => {
    const names = [
      '',
      'Żółć',
      '日本語 👩‍👩‍👧 end',
      '\uFEFFafter a byte order mark',
      'long '.repeat(400),
    ];
    const { nodeChanges } = decoded({
      nodeChanges: names.map((name) => ({ name })),
    });
    expect(nodeChanges.map(({ name }) => name)).toEqual(names);
  });

  it('reads past what the importer has no use for, and keeps what follows', () => {
    const { nodeChanges, blobs } = decoded({
      nodeChanges: [
        { guid: guid(1), derivedTextData: glyphs, opacity: 0.5 },
        { guid: guid(2), name: 'Next' },
      ],
      blobs: [{ bytes: new Uint8Array([1, 2]) }],
    });
    expect(nodeChanges).toEqual([
      { guid: guid(1), opacity: 0.5 },
      { guid: guid(2), name: 'Next' },
    ]);
    expect(blobs).toEqual([{ bytes: new Uint8Array([1, 2]) }]);
  });

  it('keeps every change of a designer, and the box and contour Figma resolved', () => {
    const guidPath = { guids: [guid(3), guid(4)] };
    const change = {
      guidPath,
      name: 'Renamed',
      opacity: 0.25,
      size: { x: 8, y: 9 },
      fillGeometry: [{ commandsBlob: 5, styleID: 1 }],
    };
    const { nodeChanges } = decoded({
      nodeChanges: [
        {
          guid: guid(1),
          symbolData: { symbolID: guid(2), symbolOverrides: [change] },
          derivedSymbolData: [{ ...change, derivedTextData: glyphs }],
        },
      ],
    });
    const { symbolData, derivedSymbolData } = nodeChanges[0]!;
    expect(symbolData?.symbolOverrides).toEqual([change]);
    const { size, fillGeometry } = change;
    expect(derivedSymbolData).toEqual([{ guidPath, size, fillGeometry }]);
  });

  it('holds a repeated id, path or contour once', () => {
    const entry = {
      guidPath: { guids: [guid(3), guid(4)] },
      fillGeometry: [{ commandsBlob: 5 }],
    };
    const { nodeChanges } = decoded({
      nodeChanges: [1, 2].map((id) => ({
        guid: guid(id),
        derivedSymbolData: [
          entry,
          { guidPath: { guids: [guid(3)] }, fillGeometry: [{ styleID: 5 }] },
        ],
      })),
    });
    const [first, second] = nodeChanges.map((node) => node.derivedSymbolData!);
    expect(second).toEqual(first);
    for (const index of [0, 1]) {
      expect(second![index]!.guidPath).toBe(first![index]!.guidPath);
      expect(second![index]!.fillGeometry![0]).toBe(
        first![index]!.fillGeometry![0],
      );
    }
    expect(first![0]!.guidPath!.guids![0]).toBe(first![1]!.guidPath!.guids![0]);
  });
});
