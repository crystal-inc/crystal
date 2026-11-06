import textExtensions from 'text-extensions';

export type FilePreviewKind =
  | 'image'
  | 'video'
  | 'text'
  | 'markdown'
  | 'pdf'
  | 'docx'
  | 'xlsx'
  | 'pptx';
export const MAX_FILE_PREVIEW_BYTES = 16 * 1024 * 1024;
const TEXT_EXTENSIONS = new Set([
  ...textExtensions,
  'toml',
  'jsonl',
  'env',
  'lock',
]);
const TEXT_FILENAMES = new Set([
  'readme',
  'license',
  'licence',
  'copying',
  'notice',
  'makefile',
  'dockerfile',
  'containerfile',
  'gemfile',
  'rakefile',
  'procfile',
]);
const FILE_EXTENSIONS = new Map<string, FilePreviewKind>([
  ['md', 'markdown'],
  ['markdown', 'markdown'],
  ['pdf', 'pdf'],
  ['docx', 'docx'],
  ['xlsx', 'xlsx'],
  ['pptx', 'pptx'],
  ['svg', 'text'],
  ...['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'heic'].map(
    (extension): [string, FilePreviewKind] => [extension, 'image'],
  ),
  ...['mp4', 'mov', 'm4v', 'webm'].map(
    (extension): [string, FilePreviewKind] => [extension, 'video'],
  ),
]);

/** Platform-independent support list. Unknown formats never get a speculative preview. */
export function filePreviewKind(
  name: string,
  mediaType = '',
  byteLength?: number,
): FilePreviewKind | null {
  if (mediaType === 'inode/directory') return null;
  const filename = name.split(/[\\/]/).at(-1)?.toLowerCase() ?? '';
  const extension = filename.split('.').at(-1) ?? '';
  // Known extensions win over ambiguous OS MIME types (for example .ts/video/mp2t).
  let kind = FILE_EXTENSIONS.get(extension);
  if (
    !kind &&
    (TEXT_EXTENSIONS.has(extension) ||
      TEXT_FILENAMES.has(filename) ||
      filename.startsWith('.env.'))
  )
    kind = 'text';
  if (!kind) {
    if (mediaType === 'image/svg+xml') kind = 'text';
    else if (mediaType.startsWith('image/')) kind = 'image';
    else if (mediaType.startsWith('video/')) kind = 'video';
    else if (mediaType === 'application/pdf') kind = 'pdf';
    else if (mediaType === 'text/markdown') kind = 'markdown';
    else if (mediaType.startsWith('text/')) kind = 'text';
  }
  // Video reads bounded ranges; all other previews must fit one native response.
  if (kind === 'video') return kind;
  if (byteLength !== undefined && byteLength > MAX_FILE_PREVIEW_BYTES)
    return null;
  return kind ?? null;
}
