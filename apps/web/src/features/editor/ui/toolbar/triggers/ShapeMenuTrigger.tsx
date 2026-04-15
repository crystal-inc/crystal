import { Square, Circle, Minus, ArrowUpRight, ImageIcon } from 'lucide-react'
import { useActiveTool } from '@/features/editor/core/hooks'

const ICONS: Record<string, typeof Square> = {
  rectangle: Square,
  ellipse: Circle,
  line: Minus,
  arrow: ArrowUpRight,
  image: ImageIcon,
}

/** Renders the active shape sub-tool icon for the menu trigger. */
export function ShapeMenuTrigger() {
  const { activeSubTools } = useActiveTool()
  const Icon = ICONS[activeSubTools['shapes'] ?? 'rectangle'] ?? Square
  return <Icon size={16} />
}
