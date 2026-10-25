import {
  useNavigation,
  type NavigationIntent,
} from '@/navigation/RouterProvider';
import { routeForCatalog } from '@/navigation/workspaceRoutes';
import { useOptionalWorkspaceCatalog } from './WorkspaceCatalogContext';
export function useCatalogNavigation() {
  const navigation = useNavigation();
  const context = useOptionalWorkspaceCatalog();
  const route = (next: Parameters<typeof navigation.navigate>[0]) =>
    routeForCatalog(next, context?.origin);
  return {
    ...navigation,
    routeForCatalog: route,
    navigate: (next: Parameters<typeof navigation.navigate>[0]) =>
      navigation.navigate(route(next)),
    captureNavigation(): NavigationIntent {
      const intent = navigation.captureNavigation();
      return Object.assign(
        (next: Parameters<typeof intent>[0]) => intent(route(next)),
        { isCurrent: intent.isCurrent },
      );
    },
  };
}
