export const LOCAL_AI_LIMITS = Object.freeze({
  protocolVersion: 1,
  envelopeBytes: 48 * 1024 * 1024,
  chunkBytes: 64 * 1024,
  textCharacters: 1_000_000,
  // Shared design policy accompanies native turns; syntax and examples remain on demand.
  nativeInstructionsCharacters: 32_000,
});
