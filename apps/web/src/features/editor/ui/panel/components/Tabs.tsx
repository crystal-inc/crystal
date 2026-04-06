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
      <div className="px-3 mb-1.5 shrink-0">
        <div
          className="flex rounded-full p-0.5 gap-0.5"
          style={{ background: 'var(--panel-input-bg)', border: '0.5px solid rgba(0,0,0,0.03)' }}
        >
          {tabs.map((tab, index) => (
            <button
              key={tab.props.label}
              type="button"
              onClick={() => setActiveIndex(index)}
              className={`flex-1 text-center py-1 rounded-full text-[11px] font-medium transition-all duration-200 cursor-pointer ${
                index === activeIndex
                  ? 'bg-surface-hover text-foreground shadow-sm'
                  : 'text-foreground-muted hover:text-foreground-secondary'
              }`}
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
