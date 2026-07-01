import { motion } from 'framer-motion';
import { WorkspaceNameField } from './WorkspaceNameField';
import { CHROME_LAYOUT_TRANSITION } from './chromeMotion';

interface WorkspaceIdentityProps {
  name: string;
  onRename: (next: string) => void;
  /** Classes for the editable-name display span (the panel header adds a
   *  hover underline tied to its `.group`; the pill doesn't). */
  nameDisplayClassName?: string;
  /** Classes for the editable-name input. */
  nameInputClassName?: string;
  /** Shared-layout id so the identity morphs between the panel header (expanded)
   *  and the collapsed pill. `layout="position"` keeps the text from squishing —
   *  only its position animates, not its box. */
  layoutId?: string;
}

/**
 * The workspace identity block: the inline-editable name stacked over the
 * team / plan label. Shared by the floating pill (collapsed chrome) and the
 * left-panel header (expanded chrome) so both read identically — the only
 * difference is the name's typography, passed via `nameDisplayClassName`.
 */
export function WorkspaceIdentity({
  name,
  onRename,
  nameDisplayClassName,
  nameInputClassName,
  layoutId,
}: WorkspaceIdentityProps) {
  return (
    <motion.div
      layoutId={layoutId}
      layout='position'
      transition={CHROME_LAYOUT_TRANSITION}
      className='flex min-w-0 flex-1 flex-col'
    >
      <WorkspaceNameField
        name={name}
        onRename={onRename}
        displayClassName={nameDisplayClassName}
        inputClassName={nameInputClassName}
      />
      <span className='truncate text-[9px] font-[350] leading-tight text-foreground-subtle'>
        Personal Team
      </span>
    </motion.div>
  );
}
