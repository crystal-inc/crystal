import type { ClassValue } from 'cn';
import { createCn } from 'cn/config';

/** Match the app's Tailwind theme so text sizes remain separate from colours. */
export const cn: (...inputs: ClassValue[]) => string = createCn({
  extend: {
    theme: {
      text: [
        'property-label',
        'caption',
        'label',
        'body',
        'section-label',
        'menu-item',
        'title',
        'display',
        'display-lg',
        'control',
      ],
      spacing: ['control'],
    },
  },
});
