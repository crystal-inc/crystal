import { describe, expect, it } from 'vitest';
import {
  filePreviewKind,
  MAX_FILE_PREVIEW_BYTES,
} from '@/shared/file-preview/filePreviewKind';

describe('file preview support', () => {
  it.each([
    ['notes.md', 'markdown'],
    ['table.csv', 'text'],
    ['script.py', 'text'],
    ['main.CPP', 'text'],
    ['query.graphql', 'text'],
    ['settings.toml', 'text'],
    ['events.jsonl', 'text'],
    ['.gitignore', 'text'],
    ['.env.local', 'text'],
    ['pnpm-lock.yaml', 'text'],
    ['Dockerfile', 'text'],
    ['/tmp/folder.name/README', 'text'],
    ['C:\\folder.name\\Makefile', 'text'],
    ['source.html', 'text'],
    ['icon.svg', 'text'],
    ['report.PDF', 'pdf'],
    ['word.docx', 'docx'],
    ['sheet.xlsx', 'xlsx'],
    ['slides.pptx', 'pptx'],
    ['photo.jpeg', 'image'],
    ['clip.mov', 'video'],
  ])('selects a renderer for %s', (name, expected) => {
    expect(filePreviewKind(name)).toBe(expected);
  });
  it('keeps dedicated formats ahead of the broad text list', () => {
    expect(filePreviewKind('notes.markdown', 'text/plain')).toBe('markdown');
    expect(filePreviewKind('asset.svg', 'image/svg+xml')).toBe('text');
    expect(filePreviewKind('notes', 'text/markdown')).toBe('markdown');
    expect(filePreviewKind('source.ts', 'video/mp2t')).toBe('text');
    expect(
      filePreviewKind('large.unknown', 'image/png', 500_000_000),
    ).toBeNull();
    expect(
      filePreviewKind('large.cpp', '', MAX_FILE_PREVIEW_BYTES + 1),
    ).toBeNull();
  });
  it('does not advertise unsupported formats or oversized full-response previews', () => {
    expect(filePreviewKind('photo.png', '', MAX_FILE_PREVIEW_BYTES)).toBe(
      'image',
    );
    expect(
      filePreviewKind('large.png', '', MAX_FILE_PREVIEW_BYTES + 1),
    ).toBeNull();
    expect(
      filePreviewKind('large.jpg', '', MAX_FILE_PREVIEW_BYTES + 1),
    ).toBeNull();
    expect(
      filePreviewKind('unknown.bin', 'application/octet-stream'),
    ).toBeNull();
    expect(filePreviewKind('legacy.ppt')).toBeNull();
    expect(
      filePreviewKind('large.xlsx', '', MAX_FILE_PREVIEW_BYTES + 1),
    ).toBeNull();
    expect(filePreviewKind('movie.mp4', '', 500_000_000)).toBe('video');
  });
});

it.each(['references.png', 'video.mp4', 'README', 'folder.pdf', 'folder'])(
  'never classifies a directory as previewable media (%s)',
  (name) => {
    expect(filePreviewKind(name, 'inode/directory', 0)).toBeNull();
  },
);
