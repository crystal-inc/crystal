import { useState, useRef, useCallback, useEffect } from 'react';
import { Settings } from 'lucide-react';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Container } from '@repo/ui-kit/containers/Container';
import { useClickOutside } from '@/hooks/useClickOutside';
import { PANEL_WIDTH } from '@/constants/canvas';
import ThemeSection from './sections/AppearanceSection';

export default function SettingsPanel() {
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => setOpen(false), []);
  useClickOutside(panelRef, close, open);

  // Escape key closes the panel
  useEffect(() => {
    if (!open) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, close]);

  return (
    <div
      ref={panelRef}
      className='fixed top-12 left-6 z-50 flex flex-col items-end gap-2'
    >
      <IconButton
        icon={Settings}
        active={open}
        onClick={() => setOpen((prev) => !prev)}
        title='Settings'
      />
      {open && (
        <Container className='rounded-2xl p-3 w-64'>
          <ThemeSection />
        </Container>
      )}
    </div>
  );
}
