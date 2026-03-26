import { Square, Circle, Minus, ArrowUpRight, ImageIcon } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'

const ICONS: Record<string, typeof Square> = {
  rectangle: Square,
  ellipse: Circle,
  line: Minus,
  arrow: ArrowUpRight,
  image: ImageIcon,
}

/** Renders the active shape sub-tool icon for the menu trigger. */
export function ShapeMenuTrigger() {
  const { activeSubTools } = useTool()
  const Icon = ICONS[activeSubTools['shapes'] ?? 'rectangle'] ?? Square
  return <Icon size={16} />
}
