import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isCrystalFileName,
  useCrystalDropZone,
} from '@/features/crystal-file/useCrystalDropZone';

afterEach(cleanup);

function Zone({ onFiles }: { onFiles: (files: File[]) => void }) {
  const { active, handlers } = useCrystalDropZone(onFiles);
  return <div aria-label='zone' data-active={active} {...handlers} />;
}

describe('useCrystalDropZone', () => {
  it('activates on a file drag, filters to .crystal on drop, and ignores non-file drags', () => {
    const onFiles = vi.fn();
    render(<Zone onFiles={onFiles} />);
    const zone = screen.getByLabelText('zone');
    fireEvent.dragEnter(zone, { dataTransfer: { types: ['Files'] } });
    expect(zone.getAttribute('data-active')).toBe('true');
    fireEvent.drop(zone, {
      dataTransfer: {
        types: ['Files'],
        files: [new File([], 'a.png'), new File([], 'B.Crystal')],
      },
    });
    expect(onFiles).toHaveBeenCalledWith([
      expect.objectContaining({ name: 'B.Crystal' }),
    ]);
    expect(zone.getAttribute('data-active')).toBe('false');
    fireEvent.dragEnter(zone, { dataTransfer: { types: ['text/plain'] } });
    expect(zone.getAttribute('data-active')).toBe('false');
    fireEvent.drop(zone, {
      dataTransfer: { types: ['Files'], files: [new File([], 'only.png')] },
    });
    expect(onFiles).toHaveBeenCalledTimes(1);
  });

  it('deactivates when the drag leaves the zone', () => {
    render(<Zone onFiles={vi.fn()} />);
    const zone = screen.getByLabelText('zone');
    fireEvent.dragEnter(zone, { dataTransfer: { types: ['Files'] } });
    expect(zone.getAttribute('data-active')).toBe('true');
    fireEvent.dragLeave(zone, { relatedTarget: document.body });
    expect(zone.getAttribute('data-active')).toBe('false');
  });
});

describe('isCrystalFileName', () => {
  it('matches the .crystal extension case-insensitively and nothing else', () => {
    expect(isCrystalFileName('Launch.crystal')).toBe(true);
    expect(isCrystalFileName('LAUNCH.CRYSTAL')).toBe(true);
    expect(isCrystalFileName('launch.crystal.png')).toBe(false);
    expect(isCrystalFileName('crystal')).toBe(false);
  });
});
