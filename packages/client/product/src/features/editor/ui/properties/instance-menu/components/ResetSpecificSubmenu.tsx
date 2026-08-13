import { ContextMenu } from '@repo/ui-kit/overlays';
import { useInstanceMenu } from '../context/InstanceMenuContext';

/**
 * "Reset specific changes" — one row per thing the instance actually overrides.
 *
 * The list comes from the same enumeration the reset runs on, so a row can
 * never offer to undo something the document does not say. A row can stand for
 * several descriptors at once (two components each defining a "Label"), which
 * is why the whole list rides on the action — and it is rendered under the key
 * that MERGED it, rather than a string rebuilt here that could disagree.
 */
export function ResetSpecificSubmenu() {
  const { state, actions, meta } = useInstanceMenu();
  return (
    <ContextMenu.Sub>
      <ContextMenu.SubTrigger disabled={!meta.hasDirectOverrides}>
        Reset specific changes
      </ContextMenu.SubTrigger>
      <ContextMenu.SubContent>
        {state.rows.map((row) => (
          <ContextMenu.Item
            key={row.key}
            onSelect={() => actions.resetRow(row)}
          >
            {row.label}
          </ContextMenu.Item>
        ))}
      </ContextMenu.SubContent>
    </ContextMenu.Sub>
  );
}
