import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';

export function PageTabLabel({ children }: { children: string }) {
  return <OverflowFadeText className='flex-1'>{children}</OverflowFadeText>;
}
