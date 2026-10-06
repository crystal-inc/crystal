import { closeSync, openSync, readSync } from 'node:fs';

const MACH_O_64_LITTLE_ENDIAN = 0xfeedfacf;
const CPU_TYPE_ARM64 = 0x0100000c;
const CPU_TYPE_X86_64 = 0x01000007;
const HEADER_BYTES = 8;

function readExecutableHeader(path: string): Uint8Array {
  const file = openSync(path, 'r');
  try {
    const header = Buffer.alloc(HEADER_BYTES);
    if (readSync(file, header, 0, HEADER_BYTES, 0) !== HEADER_BYTES) {
      throw new Error('Incomplete Crystal executable header');
    }
    return header;
  } finally {
    closeSync(file);
  }
}

export function readMacosArchitecture(
  path: string,
  readHeader = readExecutableHeader,
): 'aarch64' | 'x86_64' {
  const bytes = readHeader(path);
  const header = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    header.length !== HEADER_BYTES ||
    header.readUInt32LE(0) !== MACH_O_64_LITTLE_ENDIAN
  ) {
    throw new Error('Unsupported Crystal executable format');
  }
  switch (header.readUInt32LE(4)) {
    case CPU_TYPE_ARM64:
      return 'aarch64';
    case CPU_TYPE_X86_64:
      return 'x86_64';
    default:
      throw new Error('Unsupported Crystal executable architecture');
  }
}
