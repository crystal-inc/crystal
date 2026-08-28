import { ArrowLeft } from '@repo/ui-kit/icons';
import { TitlebarButton } from './TitlebarButton';

export function BackButton({ onClick }: { onClick(): void }) {
  return (
    <TitlebarButton label='Back' onClick={onClick}>
      <ArrowLeft aria-hidden='true' size={16} strokeWidth={1.5} />
    </TitlebarButton>
  );
}
