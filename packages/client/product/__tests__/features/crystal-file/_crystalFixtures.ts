import JSZip from 'jszip';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode, setPlainTextOnYFragment } from '@repo/engine/nodes';
import { IMPORT_ARCHIVE_LIMITS, uniformValue } from '@repo/shared';
import {
  collectAssets,
  fromWorkspace,
  pack,
  print,
} from '@repo/crystal-format';

/** Two pages, a token set, a frame with a rounded rect and a text, an image node; integral geometry throughout. */
export async function seededWorkspace(
  workspaceId = `cf-${crypto.randomUUID()}`,
) {
  const doc = await WorkspaceTesting.open({
    workspaceId,
    workspaceName: 'Seed',
  });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const imageBytes = new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13,
  ]);
  await doc.atomic('seed', () => {
    doc.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
    const [tokenId] = doc.tokenStore.allocateTokenIdentities(1);
    doc.tokenStore.setToken('core', tokenId!, {
      path: 'color.brand',
      name: 'brand',
      type: 'color',
      value: { type: 'color', source: '#5b6cff' },
    });
    graph.addNode(
      {
        ...createNode('frame', {
          transform: { x: 0, y: 0, width: 400, height: 200 },
        }),
        id: 'hero',
        name: 'Hero',
      },
      null,
    );
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 10, y: 10, width: 100, height: 40 },
          cornerRadius: { cornerRadius: uniformValue(8) },
        }),
        id: 'card',
        name: 'Card',
      },
      'hero',
    );
    graph.addNode(
      {
        ...createNode('text', {
          transform: { x: 10, y: 60, width: 200, height: 24 },
        }),
        id: 'title',
        name: 'Title',
      },
      'hero',
    );
    setPlainTextOnYFragment(
      graph.getNode('title')!.components.text!.doc,
      'Hello',
    );
    doc.addImage('sha256:img', imageBytes);
    graph.addNode(
      {
        ...createNode('image', {
          transform: { x: 120, y: 10, width: 50, height: 50 },
          image: { src: 'sha256:img', fit: 'fill' },
        }),
        id: 'pic',
        name: 'Pic',
      },
      'hero',
    );
  });
  doc.addPage('Library');
  return { doc, page, imageBytes };
}

export async function seededBundleBytes(): Promise<Uint8Array> {
  const { doc } = await seededWorkspace();
  const model = fromWorkspace(doc);
  const assets = await collectAssets(doc, model);
  const bytes = pack({
    text: print(model),
    images: assets.images,
    fonts: assets.fonts,
  });
  await doc.destroy();
  return bytes;
}

export function fileOf(bytes: Uint8Array, name: string): File {
  return new File([bytes.slice()], name, { type: 'application/zip' });
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;

interface ZipEntry {
  readonly name: string;
  readonly central: Uint8Array;
  readonly localOffset: number;
}

/**
 * Rebuilds a zip without one entry, copying every other local record and
 * central-directory record verbatim (only their offsets move). Enough to
 * tamper with a `.crystal` container so its manifest names an asset the zip
 * no longer carries.
 */
export function removeZipEntry(zip: Uint8Array, entryName: string): Uint8Array {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let eocd = zip.byteLength - 22;
  while (eocd >= 0 && view.getUint32(eocd, true) !== EOCD_SIGNATURE) eocd -= 1;
  if (eocd < 0)
    throw new Error('removeZipEntry: no end-of-central-directory record');
  const count = view.getUint16(eocd + 10, true);
  const centralOffset = view.getUint32(eocd + 16, true);

  const entries: ZipEntry[] = [];
  let cursor = centralOffset;
  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(cursor, true) !== CENTRAL_SIGNATURE)
      throw new Error('removeZipEntry: bad central record');
    const nameLength = view.getUint16(cursor + 28, true);
    const length =
      46 +
      nameLength +
      view.getUint16(cursor + 30, true) +
      view.getUint16(cursor + 32, true);
    const name = new TextDecoder().decode(
      zip.subarray(cursor + 46, cursor + 46 + nameLength),
    );
    entries.push({
      name,
      central: zip.slice(cursor, cursor + length),
      localOffset: view.getUint32(cursor + 42, true),
    });
    cursor += length;
  }
  const byOffset = [...entries].sort((a, b) => a.localOffset - b.localOffset);
  const localEnd = new Map(
    byOffset.map((entry, index) => [
      entry,
      byOffset[index + 1]?.localOffset ?? centralOffset,
    ]),
  );

  const kept = entries.filter((entry) => entry.name !== entryName);
  if (kept.length === entries.length)
    throw new Error(`removeZipEntry: no entry "${entryName}"`);
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of kept) {
    const local = zip.subarray(entry.localOffset, localEnd.get(entry)!);
    const central = entry.central.slice();
    new DataView(central.buffer).setUint32(42, offset, true);
    locals.push(local);
    centrals.push(central);
    offset += local.byteLength;
  }
  const centralSize = centrals.reduce(
    (sum, record) => sum + record.byteLength,
    0,
  );
  const end = zip.slice(eocd);
  const endView = new DataView(end.buffer);
  endView.setUint16(8, kept.length, true);
  endView.setUint16(10, kept.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + end.byteLength);
  let position = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, position);
    position += part.byteLength;
  }
  return out;
}

export async function oversizedCrystalArchive(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('design.crystal', 'small');
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  // Advertise an oversized entry without allocating hundreds of MiB in a test.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const directory = view.getUint32(bytes.length - 22 + 16, true);
  view.setUint32(
    directory + 24,
    IMPORT_ARCHIVE_LIMITS.maxEntryExpandedBytes + 1,
    true,
  );
  return bytes;
}
