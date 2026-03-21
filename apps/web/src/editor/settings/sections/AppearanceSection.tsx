import { Sun, Moon } from 'lucide-react';
import { Pill } from '@repo/ui-kit/containers/Pill';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Row } from '@repo/ui-kit/layout/Row';
import { useThemeStore } from '@/store/theme';

export default function ThemeSection() {
  const theme = useThemeStore((s) => s.theme);
  const setTheme = useThemeStore((s) => s.setTheme);

  return (
    <Row label="Theme">
      <Pill>
        <IconButton
          icon={Sun}
          active={theme === 'light'}
          onClick={() => setTheme('light')}
          title="Light"
          size={16}
        />
        <IconButton
          icon={Moon}
          active={theme === 'dark'}
          onClick={() => setTheme('dark')}
          title="Dark"
          size={16}
        />
      </Pill>
    </Row>
  );
}
