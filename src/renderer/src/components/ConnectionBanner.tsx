import { Loader2, Unplug } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cancelReconnect } from '@/lib/session'
import { useMesh } from '@/store/mesh'
import { useUi } from '@/store/ui'

/**
 * A slim bar over the content while the radio is away: reconnecting, or offline with saved history showing.
 * Connected, it takes no room. Sections that show their own "connect a radio" page don't get it as well.
 */
export function ConnectionBanner() {
  const status = useMesh((s) => s.status)
  const name = useMesh((s) => s.selfInfo?.name)
  const hasHistory = useMesh((s) => !!s.deviceKey)
  const view = useUi((s) => s.view)
  const set = useUi((s) => s.set)

  if (status === 'reconnecting') {
    return (
      <Bar icon={<Loader2 className="size-4 animate-spin" />} text={`Lost the connection to ${name ?? 'the radio'}. Reconnecting…`}>
        <Button size="sm" variant="outline" className="h-7" onClick={cancelReconnect}>
          Stop
        </Button>
      </Bar>
    )
  }
  if (status !== 'disconnected') return null
  if (!hasHistory && view !== 'map' && view !== 'settings') return null
  return (
    <Bar icon={<Unplug className="size-4" />} text={hasHistory ? 'Not connected. Showing saved history.' : 'Not connected.'}>
      <Button size="sm" className="h-7" onClick={() => set({ connectOpen: true })}>
        Connect
      </Button>
    </Bar>
  )
}

function Bar({ icon, text, children }: { icon: React.ReactNode; text: string; children: React.ReactNode }) {
  return (
    <div role="status" className="flex h-10 shrink-0 items-center gap-2.5 border-b bg-muted px-4 text-sm text-muted-foreground md:px-6">
      {icon}
      <span className="min-w-0 flex-1 truncate">{text}</span>
      {children}
    </div>
  )
}
