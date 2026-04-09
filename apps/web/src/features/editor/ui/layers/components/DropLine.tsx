interface DropLineProps {
  position: 'top' | 'bottom'
  depth?: number
}

export function DropLine({ position, depth }: DropLineProps) {
  const hasDepth = depth !== undefined
  return (
    <div
      className={`absolute h-0.5 pointer-events-none ${
        hasDepth ? 'left-0 right-0' : 'left-2 right-2'
      } ${position === 'top' ? '-top-px' : '-bottom-px'}`}
      style={hasDepth ? { marginLeft: depth * 16 + 8, marginRight: '8px' } : undefined}
    >
      <div className="absolute inset-0 bg-primary rounded-full" />
      <div className="absolute -left-1 -top-[3px] w-2 h-2 rounded-full border-2 border-primary bg-transparent" />
    </div>
  )
}
