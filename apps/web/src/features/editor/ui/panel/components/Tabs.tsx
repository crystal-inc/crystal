import { useState, Children, isValidElement, type ReactNode, type ReactElement } from 'react'
import { PanelTab, type PanelTabProps } from './Tab'

interface PanelTabsProps {
  children: ReactNode
}

/** Tab strip that switches between PanelTab children. */
export function PanelTabs({ children }: PanelTabsProps) {
  const tabs = Children.toArray(children).filter(
    (child): child is ReactElement<PanelTabProps> =>
      isValidElement(child) && child.type === PanelTab,
  )

  const [activeIndex, setActiveIndex] = useState(0)

  return (
    <>
      <div className="px-3 mb-1 shrink-0">
        <div className="flex gap-1">
          {tabs.map((tab, index) => (
            <button
              key={tab.props.label}
              type="button"
              onClick={() => setActiveIndex(index)}
              className={`flex-1 text-center py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                index === activeIndex
                  ? 'text-foreground'
                  : 'text-foreground-muted hover:text-foreground-secondary'
              }`}
              style={index === activeIndex ? { borderBottom: '1.5px solid var(--foreground)' } : { borderBottom: '1.5px solid transparent' }}
            >
              {tab.props.label}
            </button>
          ))}
        </div>
      </div>

      {tabs[activeIndex]}
    </>
  )
}
