import { useState, type ComponentProps, type ReactNode } from 'react'
import { Footprints, Loader2, Map, MessageSquare, Megaphone, Plug, Radio, Search, Settings, Unplug, Users, Wrench } from 'lucide-react'
import { toast } from 'sonner'
import { Avatar } from '@/components/NodeIcon'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useMesh } from '@/store/mesh'
import { useUi, type View } from '@/store/ui'
import { useUnreadTotal, useUrgentUnread } from '@/hooks/useConversations'
import { batteryPercent } from '@/lib/format'
import { findBlockedKey } from '@/lib/blocks'
import { useBlocks } from '@/store/blocks'
import { APP_NAME, AdvType } from '@/lib/meshcore/constants'
import { toHex } from '@/lib/meshcore/bytes'
import type { TransportKind } from '@/lib/meshcore/transports/transport'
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

const LINK_NAME: Record<TransportKind, string> = { ble: 'Bluetooth', tcp: 'Wi‑Fi', serial: 'USB' }

/** The number badge for a section: unread chats, or newly discovered nodes not yet looked at. */
export function useNavCounts(): Partial<Record<View, number>> {
  const unread = useUnreadTotal()
  const blocks = useBlocks((s) => s.list)
  const discovered = useMesh((s) => Object.keys(s.discovered).filter((k) => !s.discoveredSeen[k] && !findBlockedKey(blocks, k)).length)
  return { chats: unread, contacts: discovered }
}

export const countLabel = (view: View, n: number) => (view === 'chats' ? `${n} unread` : `${n} newly discovered`)

/** A section's count badge: red for chats while an emergency channel has unread messages. */
export const badgeClass = (urgent: boolean) =>
  cn(
    'absolute -top-1.5 left-3 min-w-4 rounded-full px-1 text-center text-[10px] leading-4 font-medium',
    urgent ? 'bg-destructive text-destructive-foreground' : 'bg-primary text-primary-foreground',
  )

export function useConnection() {
  const status = useMesh((s) => s.status)
  return { status, busy: status === 'connecting' || status === 'syncing' || status === 'reconnecting', online: status === 'connected' || status === 'syncing' }
}

/** The radio's name and connection state, for the phone's top bar. */
export function RadioStatus() {
  const self = useMesh((s) => s.selfInfo)
  const kind = useMesh((s) => s.transportKind)
  const battery = useMesh((s) => s.battery)
  const { status, busy, online } = useConnection()
  const link = online && kind ? `, ${LINK_NAME[kind]}` : ''
  const charge = online && battery && battery.milliVolts > 0 ? `, ${batteryPercent(battery.milliVolts)}%` : ''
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

/** Phones: connect, stop reconnecting, or the connection menu, depending on the state. */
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
      <DropdownMenuTrigger asChild>
        <Button size="icon" variant="ghost" className="size-10" aria-label="Connection">
          <Plug className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="font-normal text-muted-foreground">{label}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => set({ connectOpen: true })}>Switch radio…</DropdownMenuItem>
        <DropdownMenuItem onClick={() => void disconnect()}>Disconnect</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export async function sendAdvert(flood: boolean) {
  try {
    await requireClient().sendSelfAdvert(flood)
    toast.success(flood ? 'Flood advert sent' : 'Zero-hop advert sent')
  } catch (e) {
    toast.error('Advert failed', { description: errorText(e) })
  }
}

/** Sends an advert: an icon button on a phone, a rail button on the desktop. */
export function AdvertMenu({ variant }: { variant: 'icon' | 'rail' }) {
  const { online } = useConnection()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {variant === 'icon' ? (
          <Button size="icon" variant="ghost" className="size-10" disabled={!online} aria-label="Send advert">
            <Megaphone className="size-4" />
          </Button>
        ) : (
          <RailButton icon={Megaphone} label="Advert" disabled={!online} tip="Tell other nodes about this radio" />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side={variant === 'rail' ? 'right' : 'bottom'}>
        <DropdownMenuItem onClick={() => void sendAdvert(false)}>Zero-hop (neighbours only)</DropdownMenuItem>
        <DropdownMenuItem onClick={() => void sendAdvert(true)}>Flood (whole mesh)</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function showTracking() {
  setTrackingMin(false)
  useUi.getState().set({ view: 'map' })
}

/** The quick switcher's shortcut, as this platform writes it. */
export const SWITCHER_KEYS = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl+K'

/**
 * A rail entry: icon over its name, like the phone's tab bar. `tip` adds a tooltip to the right. Props reach the
 * button itself, so it can be a menu trigger.
 */
function RailButton({
  icon: Icon,
  label,
  tip,
  active = false,
  count = 0,
  countText,
  urgent = false,
  iconClassName,
  className,
  ...props
}: ComponentProps<'button'> & {
  icon: typeof MessageSquare
  label: string
  tip?: string
  active?: boolean
  count?: number
  countText?: string
  urgent?: boolean
  iconClassName?: string
}) {
  const button = (
    <button
      type="button"
      className={cn(
        'flex h-[52px] w-14 shrink-0 flex-col items-center justify-center gap-1 rounded-md text-[11px] leading-none transition-colors duration-150 disabled:pointer-events-none disabled:opacity-40',
        active
          ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
          : 'text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
        className,
      )}
      {...props}
    >
      <span className="relative">
        <Icon className={cn('size-5', active && 'text-primary', iconClassName)} />
        {count > 0 && (
          <span className={badgeClass(urgent)} aria-label={countText}>
            {count > 99 ? '99+' : count}
          </span>
        )}
      </span>
      {label}
    </button>
  )
  if (!tip) return button
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="right">{tip}</TooltipContent>
    </Tooltip>
  )
}

function StatusDot({ className }: { className?: string }) {
  const { busy, online } = useConnection()
  return (
    <span
      className={cn(
        'absolute -right-1 -bottom-1 size-3 rounded-full border-2 border-sidebar',
        online ? 'bg-success' : busy ? 'bg-warning' : 'bg-muted-foreground',
        className,
      )}
      aria-hidden
    />
  )
}

function RadioAvatar({ size }: { size: number }) {
  const self = useMesh((s) => s.selfInfo)
  if (self) return <Avatar name={self.name} seed={toHex(self.publicKey)} type={AdvType.Chat} size={size} />
  return (
    <span className="flex items-center justify-center rounded-md bg-muted text-muted-foreground" style={{ width: size, height: size }} aria-hidden>
      <Radio className="size-5" />
    </span>
  )
}

/** The radio's card: who it is, how it's connected, its battery, and connection actions. */
function RadioCard({ onDone }: { onDone: () => void }) {
  const self = useMesh((s) => s.selfInfo)
  const kind = useMesh((s) => s.transportKind)
  const label = useMesh((s) => s.transportLabel)
  const battery = useMesh((s) => s.battery)
  const hasHistory = useMesh((s) => !!s.deviceKey)
  const set = useUi((s) => s.set)
  const { status, busy, online } = useConnection()
  const act = (fn: () => void) => () => {
    onDone()
    fn()
  }

  const line = online && kind ? `Connected over ${LINK_NAME[kind]}` : status === 'disconnected' && hasHistory ? 'Not connected, showing saved history' : STATUS_TEXT[status]

  return (
    <div className="text-sm">
      <div className="flex items-center gap-3 p-4">
        <span className="relative">
          <RadioAvatar size={40} />
          <StatusDot className="border-popover" />
        </span>
        <div className="min-w-0">
          <p className="truncate font-semibold">{self?.name ?? 'No radio connected'}</p>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {busy && <Loader2 className="size-3 shrink-0 animate-spin" />}
            <span className="truncate">{line}</span>
          </p>
        </div>
      </div>

      {online && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 border-t px-4 py-3 text-xs">
          <dt className="text-muted-foreground">Address</dt>
          <dd className="truncate text-right font-mono">{label}</dd>
          {battery && (
            <>
              <dt className="text-muted-foreground">Battery</dt>
              <dd className="text-right tabular-nums">
                {battery.milliVolts > 0 ? `${batteryPercent(battery.milliVolts)}%, ${(battery.milliVolts / 1000).toFixed(2)} V` : 'External power'}
              </dd>
            </>
          )}
          {battery?.totalKb ? (
            <>
              <dt className="text-muted-foreground">Storage</dt>
              <dd className="text-right tabular-nums">
                {battery.usedKb ?? 0} of {battery.totalKb} KB
              </dd>
            </>
          ) : null}
        </dl>
      )}

      <div className="border-t p-1.5">
        {status === 'disconnected' ? (
          <div className="p-1.5">
            <Button className="w-full" onClick={act(() => set({ connectOpen: true }))}>
              Connect a radio
            </Button>
          </div>
        ) : status === 'reconnecting' ? (
          <CardAction onClick={act(cancelReconnect)}>Stop reconnecting</CardAction>
        ) : (
          <>
            <CardAction onClick={act(() => set({ connectOpen: true }))}>Switch radio…</CardAction>
            <CardAction onClick={act(() => void disconnect())}>Disconnect</CardAction>
          </>
        )}
        {online && <CardAction onClick={act(() => set({ view: 'settings', settingsTab: 'device' }))}>Radio settings</CardAction>}
      </div>
    </div>
  )
}

function CardAction({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="block w-full rounded-sm px-2.5 py-1.5 text-left transition-colors duration-150 hover:bg-accent">
      {children}
    </button>
  )
}

/** Top of the rail: the radio, its connection state and battery. Opens the radio card. */
function RadioButton() {
  const self = useMesh((s) => s.selfInfo)
  const kind = useMesh((s) => s.transportKind)
  const battery = useMesh((s) => s.battery)
  const { status, online } = useConnection()
  const [open, setOpen] = useState(false)
  const pct = online && battery && battery.milliVolts > 0 ? batteryPercent(battery.milliVolts) : null
  const summary = [self?.name ?? 'No radio', online && kind ? `${STATUS_TEXT[status]} over ${LINK_NAME[kind]}` : STATUS_TEXT[status], pct != null ? `battery ${pct}%` : null]
    .filter(Boolean)
    .join(', ')

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={summary}
              className="flex w-14 shrink-0 flex-col items-center gap-1.5 rounded-md pt-2 pb-1.5 transition-colors duration-150 hover:bg-sidebar-accent"
            >
              <span className="relative">
                <RadioAvatar size={36} />
                <StatusDot />
              </span>
              <span className={cn('h-[11px] text-[11px] leading-none tabular-nums', pct != null && pct <= 20 ? 'text-warning' : 'text-muted-foreground')}>
                {pct != null ? `${pct}%` : status === 'disconnected' ? 'Offline' : ''}
              </span>
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="right">{summary}</TooltipContent>
      </Tooltip>
      <PopoverContent side="right" align="start" sideOffset={8} className="w-72 p-0">
        <RadioCard onDone={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  )
}

/** Desktop navigation: a narrow rail, leaving the width to each section's own list and content. */
export function NavRail() {
  const view = useUi((s) => s.view)
  const set = useUi((s) => s.set)
  const tracking = useTracking((s) => Object.keys(s.nodes).length)
  const counts = useNavCounts()
  const urgent = useUrgentUnread()
  const item = ({ view: v, label, icon }: (typeof NAV)[number]) => {
    const count = counts[v] ?? 0
    return (
      <RailButton
        key={v}
        icon={icon}
        label={label}
        active={view === v}
        aria-current={view === v ? 'page' : undefined}
        count={count}
        countText={countLabel(v, count)}
        urgent={v === 'chats' && urgent}
        onClick={() => set({ view: v })}
      />
    )
  }

  return (
    <aside className="flex w-[72px] shrink-0 flex-col items-center gap-1 overflow-y-auto border-r bg-sidebar py-2 text-sidebar-foreground [scrollbar-width:none]">
      <RadioButton />
      <div className="my-1 h-px w-8 shrink-0 bg-border" />
      <RailButton icon={Search} label="Search" tip={`Find a chat, contact or action (${SWITCHER_KEYS})`} onClick={() => set({ switcherOpen: true })} />
      <nav aria-label="Main" className="flex flex-col items-center gap-1">
        {NAV.filter((n) => n.view !== 'settings').map(item)}
      </nav>
      <div className="mt-auto flex flex-col items-center gap-1 pt-2">
        {tracking > 0 && (
          <RailButton
            icon={Footprints}
            label="Tracking"
            iconClassName="text-primary"
            tip={`Tracking ${tracking} ${tracking === 1 ? 'node' : 'nodes'}. Show on the map`}
            onClick={showTracking}
          />
        )}
        <AdvertMenu variant="rail" />
        {item(NAV.find((n) => n.view === 'settings')!)}
      </div>
    </aside>
  )
}
