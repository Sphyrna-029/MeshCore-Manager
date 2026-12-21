import { LockKeyhole, WifiOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Contact } from '@/lib/meshcore/types'
import { LoginForm } from '../remote/LoginForm'

/**
 * Where a room's page or chat would be until you log in: a room sends its posts and pages only to radios logged in to
 * it. With whole pages saved from earlier visits, offline mode shows those instead.
 */
export function RoomLogin({
  contact,
  title,
  online,
  savedPages,
  onOffline,
}: {
  contact: Contact
  title: string
  online: boolean
  /** Pages with a whole copy saved here. */
  savedPages: number
  onOffline: () => void
}) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-sm px-6 py-12">
        <div className="mb-6 text-center">
          <LockKeyhole className="mx-auto mb-3 size-8 text-muted-foreground" aria-hidden />
          <h3 className="font-medium">Log in to {title}</h3>
          <p className="mt-1 text-sm text-muted-foreground">The room sends its posts and pages only to radios that are logged in.</p>
        </div>
        {online ? (
          <LoginForm contact={contact} hint="Leave it blank to join as a guest, if the room allows guests." wide />
        ) : (
          <p className="rounded-lg border border-dashed px-4 py-3 text-center text-sm text-muted-foreground">Connect a radio to log in.</p>
        )}
        {savedPages > 0 && (
          <div className="mt-8">
            <div className="mb-4 flex items-center gap-3 text-xs text-muted-foreground">
              <div className="h-px flex-1 bg-border" />
              or
              <div className="h-px flex-1 bg-border" />
            </div>
            <Button variant="outline" className="w-full" onClick={onOffline}>
              <WifiOff className="size-4" /> Offline mode
            </Button>
            <p className="mt-2 text-center text-xs text-muted-foreground">
              Read the {savedPages === 1 ? 'page' : `${savedPages} pages`} saved from this room. Nothing is sent.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
