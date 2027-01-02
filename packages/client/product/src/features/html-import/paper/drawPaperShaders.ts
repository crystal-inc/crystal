import type { HtmlDesign } from '../core/htmlDesign';
import type { DrawShader } from './jsxToHtml';
import type { PreparedPicture } from './preparePaperPicture';

/** A layer that is a shader, or code that imports one; the package is loaded only for them. */
const SHADER = /"component":"Shader|paper(?:-design\/|:)shaders/;

/**
 * Reads a design of Paper with its shaders. Some first work a new picture out of the one they
 * draw over, which takes a while, so a design with such a shader is read once to find those
 * pictures and once more with them. A picture that cannot be prepared leaves the shader out.
 */
export async function drawPaperShaders(
  text: string,
  read: (drawShader?: DrawShader) => HtmlDesign,
  signal?: AbortSignal,
): Promise<HtmlDesign> {
  if (!SHADER.test(text)) return read();
  const [{ drawPaperShader }, { preparePaperPicture, preparesPicture }] =
    await Promise.all([
      import('./paperShaders'),
      import('./preparePaperPicture'),
    ]);
  const pictures = new Map<string, PreparedPicture | null>();
  const wanted = new Map<string, { name: string; image: string }>();
  const drawShader: DrawShader = (name, title, props) => {
    const { image } = props;
    if (typeof image !== 'string' || !image || !preparesPicture(name))
      return drawPaperShader(name, title, props);
    const key = `${name} ${image}`;
    const picture = pictures.get(key);
    if (!picture) {
      if (picture === undefined) wanted.set(key, { name, image });
      return null;
    }
    return drawPaperShader(name, title, props, picture);
  };
  const design = read(drawShader);
  if (wanted.size === 0) return design;
  // One at a time: each keeps the processor busy.
  for (const [key, { name, image }] of wanted) {
    signal?.throwIfAborted();
    pictures.set(key, await preparePaperPicture(name, image));
  }
  signal?.throwIfAborted();
  return read(drawShader);
}
