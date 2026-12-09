import { describe, expect, it } from 'vitest';
import {
  filePreviewKind,
  MAX_FILE_PREVIEW_BYTES,
} from '@/shared/file-preview/filePreviewKind';

describe('file preview support', () => {
  it('chooses a renderer for supported names across formats and platforms', () => {
    const previews = [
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
    ] as const;

    for (const [name, expected] of previews) {
      expect(filePreviewKind(name), name).toBe(expected);
    }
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
      filePreviewKind('unknown.bin', 'application/octet-stream'),
    ).toBeNull();
    expect(filePreviewKind('legacy.ppt')).toBeNull();
    expect(
      filePreviewKind('large.xlsx', '', MAX_FILE_PREVIEW_BYTES + 1),
    ).toBeNull();
    expect(filePreviewKind('movie.mp4', '', 500_000_000)).toBe('video');
  });
});

it('never classifies a directory as previewable media', () => {
  for (const name of [
    'references.png',
    'video.mp4',
    'README',
    'folder.pdf',
    'folder',
  ]) {
    expect(filePreviewKind(name, 'inode/directory', 0), name).toBeNull();
  }
});
