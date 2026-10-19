declare module 'wawoff2/decompress.js' {
  /** Decode a WOFF2 font into its TrueType/OpenType bytes; rejects on malformed input. */
  export default function decompress(bytes: Uint8Array): Promise<Uint8Array>;
}
