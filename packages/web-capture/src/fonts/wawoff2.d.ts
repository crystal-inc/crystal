declare module 'wawoff2/decompress.js' {
  /**
   * Decode a WOFF2 font into its TrueType/OpenType bytes; rejects on malformed input. The answer
   * is a view into the decoder's own memory, which the next call overwrites: use `decodeWoff2`.
   */
  export default function decompress(bytes: Uint8Array): Promise<Uint8Array>;
}
