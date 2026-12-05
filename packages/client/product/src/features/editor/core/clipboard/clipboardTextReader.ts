import {
  fontTupleKey,
  nodeImageKeysOfText,
  scanTextDocFonts,
  textFragmentToPmJson,
  type BaseNode,
  type NodeImageScope,
  type TextComponent,
  type TextDocJson,
} from '@repo/engine/nodes';

/**
 * Reads of text bodies shared by every step of one clipboard capture. A copied
 * body is converted once however many questions the capture asks of it.
 * Call-local: owned by one capture and released with it; keyed by body or
 * node identity, which no write can reach during that synchronous capture.
 * A frozen node carries its body as PM-JSON already; pass it as `body`.
 */
export interface ClipboardTextReader {
  json(text: TextComponent): TextDocJson;
  /** The node's own text body, or `undefined` when it has none. */
  body(node: BaseNode): TextDocJson | undefined;
  fontTuples(node: BaseNode, body?: TextDocJson): readonly string[];
  imageKeys(
    node: BaseNode,
    body?: TextDocJson,
    scope?: NodeImageScope,
  ): readonly string[];
}

export function createClipboardTextReader(): ClipboardTextReader {
  const json = new WeakMap<object, TextDocJson>();
  const fonts = new WeakMap<object, readonly string[]>();
  const images = new WeakMap<BaseNode, readonly string[]>();
  const ownImages = new WeakMap<BaseNode, readonly string[]>();
  const read = (text: TextComponent): TextDocJson => {
    const body = text.doc;
    let value = json.get(body);
    if (!value) {
      value = textFragmentToPmJson(body);
      json.set(body, value);
    }
    return value;
  };
  const reader: ClipboardTextReader = {
    json: read,
    body: (node) => node.components.text && read(node.components.text),
    fontTuples(node, body) {
      const doc = body ?? reader.body(node);
      if (!doc) return [];
      let value = fonts.get(doc);
      if (!value) {
        value = scanTextDocFonts(doc).map((font) =>
          fontTupleKey(font.family, font.weight, font.italic),
        );
        fonts.set(doc, value);
      }
      return value;
    },
    imageKeys(node, body, scope) {
      const cache = scope?.overrides === false ? ownImages : images;
      let value = cache.get(node);
      if (!value) {
        value = nodeImageKeysOfText(node, body ?? reader.body(node), scope);
        cache.set(node, value);
      }
      return value;
    },
  };
  return reader;
}
