import { BatteryMedium, Footprints, Loader2, Map, MessageSquare, Megaphone, Plug, Settings, Unplug, Users, Wrench } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useMesh } from '@/store/mesh'
import { useUi, type View } from '@/store/ui'
import { useUnreadTotal } from '@/hooks/useConversations'
import { batteryPercent } from '@/lib/format'
import { findBlockedKey } from '@/lib/blocks'
import { useBlocks } from '@/store/blocks'
import { APP_NAME } from '@/lib/meshcore/constants'
import { cancelReconnect, disconnect, errorText, requireClient } from '@/lib/session'
import { cn } from '@/lib/utils'
import { setTrackingMin, useTracking } from '@/store/tracking'

export const NAV: Array<{ view: View; label: string; icon: typeof MessageSquare }> = [
  { view: 'chats', label: 'Chats', icon: MessageSquare },
  { view: 'contacts', label: 'Contacts', icon: Users },
  { view: 'map', label: 'Map', icon: Map },
  { view: 'tools', label: 'Tools', icon: Wrench },
  { view: 'settings', label: 'Settings', icon: Settings },
]

const STATUS_TEXT = {
  disconnected: 'Not connected',
  connecting: 'Connecting…',
  syncing: 'Syncing…',
  connected: 'Connected',
  reconnecting: 'Reconnecting…',
} as const

/** The number badge for a section: unread chats, or newly discovered nodes not yet looked at. */
export function useNavCounts(): Partial<Record<View, number>> {
  const unread = useUnreadTotal()
  const blocks = useBlocks((s) => s.list)
  const discovered = useMesh((s) => Object.keys(s.discovered).filter((k) => !s.discoveredSeen[k] && !findBlockedKey(blocks, k)).length)
  return { chats: unread, contacts: discovered }
}

export const countLabel = (view: View, n: number) => (view === 'chats' ? `${n} unread` : `${n} newly discovered`)

function useConnection() {
  const status = useMesh((s) => s.status)
  return { status, busy: status === 'connecting' || status === 'syncing' || status === 'reconnecting', online: status === 'connected' || status === 'syncing' }
}

/** The radio's name and connection state. `withBattery` adds the charge, for layouts without the sidebar footer. */
export function RadioStatus({ withBattery = false }: { withBattery?: boolean }) {
  const self = useMesh((s) => s.selfInfo)
  const kind = useMesh((s) => s.transportKind)
  const battery = useMesh((s) => s.battery)
  const { status, busy, online } = useConnection()
  const link = online && kind ? `, ${kind === 'ble' ? 'Bluetooth' : kind === 'tcp' ? 'Wi‑Fi' : 'USB'}` : ''
  const charge = withBattery && online && battery && battery.milliVolts > 0 ? `, ${batteryPercent(battery.milliVolts)}%` : ''
  return (
    <div className="min-w-0 flex-1">
      <p className="truncate text-sm font-semibold">{self?.name ?? APP_NAME}</p>
      <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
        {busy ? <Loader2 className="size-3 animate-spin" /> : online ? <Plug className="size-3 text-success" /> : <Unplug className="size-3" />}
        <span className="truncate">
          {STATUS_TEXT[status]}
          {link}
          {charge}
        </span>
      </p>
    </div>
  )
}

/** Connect, stop reconnecting, or the connection menu, depending on the state. */
export function ConnectionControl() {
  const set = useUi((s) => s.set)
  const label = useMesh((s) => s.transportLabel)
  const { status } = useConnection()
  if (status === 'disconnected') {
    return (
      <Button size="sm" onClick={() => set({ connectOpen: true })}>
        Connect
      </Button>
    )
  }
  if (status === 'reconnecting') {
    return (
      <Button size="sm" variant="outline" onClick={cancelReconnect}>
        Stop
      </Button>
    )
  }
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button size="icon" variant="ghost" className="size-8 pointer-coarse:size-10" aria-label="Connection">
              <Plug className="size-4" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>Connection</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="font-normal text-muted-foreground">{label}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => set({ connectOpen: true })}>Switch radio…</DropdownMenuItem>
        <DropdownMenuItem onClick={() => void disconnect()}>Disconnect</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

async function advert(flood: boolean) {
  try {
    await requireClient().sendSelfAdvert(flood)
    toast.success(flood ? 'Flood advert sent' : 'Zero-hop advert sent')
  } catch (e) {
    toast.error('Advert failed', { description: errorText(e) })
  }
}

/** Sends an advert. `iconOnly` for narrow layouts. */
export function AdvertMenu({ iconOnly = false }: { iconOnly?: boolean }) {
  const { online } = useConnection()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {iconOnly ? (
          <Button size="icon" variant="ghost" className="size-10" disabled={!online} aria-label="Send advert">
            <Megaphone className="size-4" />
          </Button>
        ) : (
          <Button size="sm" variant="outline" className="h-7 gap-1.5 px-2 text-xs" disabled={!online}>
            <Megaphone className="size-3.5" />
            Advert
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => void advert(false)}>Zero-hop (neighbours only)</DropdownMenuItem>
        <DropdownMenuItem onClick={() => void advert(true)}>Flood (whole mesh)</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function showTracking() {
  setTrackingMin(false)
  useUi.getState().set({ view: 'map' })
}

export function Sidebar() {
  const view = useUi((s) => s.view)
  const set = useUi((s) => s.set)
  const battery = useMesh((s) => s.battery)
  const tracking = useTracking((s) => Object.keys(s.nodes).length)
  const hasHistory = useMesh((s) => !!s.deviceKey)
  const counts = useNavCounts()
  const { status, online } = useConnection()

  return (
    <aside className="flex w-[248px] shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground">
      <div className="flex h-14 items-center gap-3 border-b px-4">
        <RadioStatus />
        <ConnectionControl />
      </div>

      <nav className="flex flex-col gap-0.5 p-2" aria-label="Main">
        {NAV.map(({ view: v, label, icon: Icon }) => {
          const count = counts[v] ?? 0
          return (
            <button
              key={v}
              onClick={() => set({ view: v })}
              aria-current={view === v ? 'page' : undefined}
              className={cn(
                'flex h-9 items-center gap-3 rounded-md px-3 text-sm transition-colors duration-150',
                view === v
                  ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                  : 'text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
              )}
            >
              <Icon className="size-4" />
              <span className="flex-1 text-left">{label}</span>
              {count > 0 && (
                <span className="min-w-5 rounded-md bg-primary px-1.5 text-center text-xs font-medium text-primary-foreground" aria-label={countLabel(v, count)}>
                  {count > 99 ? '99+' : count}
                </span>
              )}
            </button>
          )
        })}
      </nav>

      <div className="mt-auto" />
      {tracking > 0 && (
        <div className="px-2 pb-2">
          <button
            onClick={showTracking}
            className="flex h-8 w-full items-center gap-3 rounded-md px-3 text-xs text-muted-foreground transition-colors duration-150 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
            title="Show tracking on the map"
          >
            <Footprints className="size-4 text-primary" />
            Tracking {tracking} {tracking === 1 ? 'node' : 'nodes'}
          </button>
        </div>
      )}
      <div className="flex items-center gap-2 border-t px-4 py-3 text-xs text-muted-foreground">
        {battery && online ? (
          <Tooltip>
            <TooltipTrigger className="flex items-center gap-1.5">
              <BatteryMedium className="size-4" />
              {battery.milliVolts > 0 ? `${batteryPercent(battery.milliVolts)}%` : 'External power'}
            </TooltipTrigger>
            <TooltipContent>
              {(battery.milliVolts / 1000).toFixed(2)} V
              {battery.totalKb ? ` · storage ${battery.usedKb}/${battery.totalKb} KB` : ''}
            </TooltipContent>
          </Tooltip>
        ) : (
          <span>{status === 'disconnected' && hasHistory ? 'Offline · saved history' : ''}</span>
        )}
        <div className="ml-auto">
          <AdvertMenu />
        </div>
      </div>
    </aside>
  )
}
