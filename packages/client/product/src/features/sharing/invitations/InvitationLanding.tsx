import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { useInvitationLanding } from '../core/hooks/useInvitationLanding';
import { InvitationScreen } from '../ui/InvitationScreen';
export function InvitationLanding({ token }: { token: string | null }) {
  const { hosted } = useWorkspaceCatalog();
  return (
    <InvitationContent key={`${hosted?.scope.key}:${token}`} token={token} />
  );
}
function InvitationContent({ token }: { token: string | null }) {
  const { navigate } = useNavigation();
  const state = useInvitationLanding(token);
  return (
    <InvitationScreen
      state={state}
      onBack={() => navigate({ screen: 'dashboard' })}
    />
  );
}
