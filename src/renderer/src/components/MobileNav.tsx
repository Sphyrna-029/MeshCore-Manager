import { Footprints } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useUi } from '@/store/ui'
import { useTracking } from '@/store/tracking'
import { cn } from '@/lib/utils'
import { AdvertMenu, ConnectionControl, NAV, RadioStatus, countLabel, showTracking, useNavCounts } from './Sidebar'

/** Phones: the radio's status and actions, in place of the sidebar's header and footer. */
export function MobileTopBar() {
  const tracking = useTracking((s) => Object.keys(s.nodes).length)
  return (
    <header className="box-content flex h-14 shrink-0 items-center gap-1 border-b bg-sidebar pt-[env(safe-area-inset-top)] pr-2 pl-4 text-sidebar-foreground">
      <RadioStatus withBattery />
      {tracking > 0 && (
        <Button size="icon" variant="ghost" className="size-10" onClick={showTracking} aria-label={`Tracking ${tracking} ${tracking === 1 ? 'node' : 'nodes'}`}>
          <Footprints className="size-4 text-primary" />
        </Button>
      )}
      <AdvertMenu iconOnly />
      <ConnectionControl />
    </header>
  )
}

/** Phones: the main sections as a tab bar along the bottom. */
export function MobileTabBar() {
  const view = useUi((s) => s.view)
  const set = useUi((s) => s.set)
  const counts = useNavCounts()
  return (
    <nav aria-label="Main" className="flex shrink-0 border-t bg-sidebar pb-[env(safe-area-inset-bottom)] text-sidebar-foreground">
      {NAV.map(({ view: v, label, icon: Icon }) => {
        const count = counts[v] ?? 0
        const active = view === v
        return (
          <button
            key={v}
            onClick={() => set({ view: v })}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex h-14 flex-1 flex-col items-center justify-center gap-1 text-[11px] transition-colors duration-150',
              active ? 'font-medium text-primary' : 'text-muted-foreground',
            )}
          >
            <span className="relative">
              <Icon className="size-5" />
              {count > 0 && (
                <span
                  className="absolute -top-1.5 left-3 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-medium text-primary-foreground"
                  aria-label={countLabel(v, count)}
                >
                  {count > 99 ? '99+' : count}
                </span>
              )}
            </span>
            {label}
          </button>
        )
      })}
    </nav>
  )
}
