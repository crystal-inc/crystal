import { motion } from 'framer-motion'

/** The single animated selection surface shared by toolbar destinations. */
export function SelectionBubble() {
  return (
    <motion.div
      layoutId="primary-toolbar-selection"
      data-toolbar-selection-bubble
      data-native-toolbar-glass="selection"
      className="pointer-events-none absolute inset-0 z-0 rounded-full bg-foreground/10"
      transition={{ type: 'spring', stiffness: 500, damping: 38 }}
    />
  )
}
