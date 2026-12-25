import { PanelAddButton } from './PanelAddButton';

export function AddTokenButton({
  onCreate,
}: {
  readonly onCreate: (anchor: DOMRect, trigger: HTMLButtonElement) => void;
}) {
  return (
    <PanelAddButton
      label='Add token'
      onClick={(event) =>
        onCreate(
          event.currentTarget.getBoundingClientRect(),
          event.currentTarget,
        )
      }
    />
  );
}
