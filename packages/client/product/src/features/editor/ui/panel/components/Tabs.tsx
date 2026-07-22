import { useState, Children, isValidElement, type ReactNode, type ReactElement } from 'react'
import { PanelTab, type PanelTabProps } from './Tab'

interface PanelTabsProps {
  children: ReactNode
}

/** Tab strip that switches between PanelTab children — underline style. */
export function PanelTabs({ children }: PanelTabsProps) {
  const tabs = Children.toArray(children).filter(
    (child): child is ReactElement<PanelTabProps> =>
      isValidElement(child) && child.type === PanelTab,
  )

  const [activeLabel, setActiveLabel] = useState(tabs[0]?.props.label ?? '')
  const activeTab = tabs.find((t) => t.props.label === activeLabel) ?? tabs[0]

  return (
    <>
      <div
        className="flex px-3 mb-2 shrink-0 gap-4"
        style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
      >
        {tabs.map((tab) => {
          const active = tab.props.label === activeLabel
          return (
            <button
              key={tab.props.label}
              type="button"
              onClick={() => setActiveLabel(tab.props.label)}
              className={`relative py-2 text-section-label font-medium transition-colors cursor-pointer ${
                active
                  ? 'text-foreground'
                  : 'text-foreground-muted hover:text-foreground-secondary'
              }`}
            >
              {tab.props.label}
              {active && (
                <span
                  className="absolute left-0 right-0 bottom-0 h-[1.5px] bg-primary"
                  style={{ marginBottom: '-0.5px' }}
                />
              )}
            </button>
          )
        })}
      </div>

      {activeTab}
    </>
  )
}
