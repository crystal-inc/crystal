import type { ReactElement } from 'react';
import { render } from '@testing-library/react';
import { RouterProvider } from '@/navigation/RouterProvider';

export function renderWithRouter(ui: ReactElement) {
  return render(ui, { wrapper: RouterProvider });
}
