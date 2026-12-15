type Tree = { type: string; children?: unknown[] };
export function slugify(text: string): string;
export default function rehypeHeadingAnchors(): (tree: Tree) => void;
