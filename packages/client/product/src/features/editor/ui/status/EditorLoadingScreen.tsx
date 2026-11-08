import { LoadingScreen } from '@/shared/app-shell/layouts/LoadingScreen';

/** Opening something under the editor's frame: the product's loading bar, the way back beside it. */
export function EditorLoadingScreen({
  onBack,
  message = 'Opening file…',
}: {
  readonly onBack: () => void;
  readonly message?: string;
}) {
  return <LoadingScreen label={message} onBack={onBack} />;
}
