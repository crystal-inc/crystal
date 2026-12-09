import type { RasterExportGeometry } from '@repo/engine/export';

function isI32(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= -0x80000000 &&
    value <= 0x7fffffff
  );
}

/** The native JSON and binary/WASM projections share one signed device-pixel contract. */
export function parseRasterExportGeometry(
  value: unknown,
): RasterExportGeometry {
  if (
    !Array.isArray(value) ||
    value.length !== 4 ||
    !isI32(value[0]) ||
    !isI32(value[1]) ||
    !isI32(value[2]) ||
    !isI32(value[3])
  )
    throw new Error('Invalid raster export geometry tuple');
  const [deviceLeft, deviceTop, deviceWidth, deviceHeight] = value as [
    number,
    number,
    number,
    number,
  ];
  if (deviceWidth <= 0 || deviceHeight <= 0)
    throw new Error('Invalid raster export geometry dimensions');
  return Object.freeze({ deviceLeft, deviceTop, deviceWidth, deviceHeight });
}

/** Decode the four signed i32 device values owned by one completed node export. */
export function decodeRasterExportGeometry(
  bytes: Uint8Array,
): RasterExportGeometry {
  if (bytes.byteLength !== 16)
    throw new Error('Invalid raster export geometry length');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return parseRasterExportGeometry(
    [0, 4, 8, 12].map((offset) => view.getInt32(offset, true)),
  );
}
