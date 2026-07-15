import { browser } from "@wdio/globals";

const MAX_MISMATCH_PERCENT = 0.5;

export async function matchCanvasVisual(
  root: WebdriverIO.Element,
  tag: string,
): Promise<void> {
  if (tag.trim().length === 0) throw new Error("Canvas visual tag cannot be empty");

  const mismatch = await browser.checkElement(root, tag, {
    ignoreAntialiasing: true,
  });
  if (typeof mismatch !== "number") {
    throw new Error(
      "Canvas visual comparison requires a single-browser numeric mismatch result",
    );
  }
  if (mismatch > MAX_MISMATCH_PERCENT) {
    throw new Error(
      `Canvas visual ${JSON.stringify(tag)} differs by ${mismatch}%; maximum is ${MAX_MISMATCH_PERCENT}%`,
    );
  }
}
