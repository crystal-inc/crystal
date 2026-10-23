import type { ReactNode, ReactElement } from 'react';
import { render } from '@testing-library/react';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { RouterProvider } from '@/navigation/RouterProvider';
import { signedInProductAuth } from '../features/auth/_testProductRuntime';

/** Render `ui` where the product renders it: under the router and a signed-in session. */
export function renderSignedInWithRouter(ui: ReactElement) {
  const auth = signedInProductAuth();
  return render(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <RouterProvider>
        <AuthServicesProvider session={auth.session} api={auth.api}>
          {children}
        </AuthServicesProvider>
      </RouterProvider>
    ),
  });
}
