import { useEffect } from 'react'
import { toast } from 'sonner'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { NavRail } from '@/components/NavRail'
import { ConnectionBanner } from '@/components/ConnectionBanner'
import { QuickSwitcher } from '@/components/QuickSwitcher'
import { MobileTabBar, MobileTopBar } from '@/components/MobileNav'
import { useIsMobile } from '@/hooks/useIsMobile'
import { usePhoneBack } from '@/hooks/usePhoneBack'
import { useApplyTheme } from '@/hooks/useTheme'
import { ChatsView } from '@/features/chats/ChatsView'
import { ContactsView } from '@/features/contacts/ContactsView'
import { MapView } from '@/features/map/MapView'
import { ToolsView } from '@/features/tools/ToolsView'
import { SettingsView } from '@/features/settings/SettingsView'
import { ConnectDialog } from '@/features/connect/ConnectDialog'
import { DevicePicker, PairingDialog } from '@/features/connect/DevicePicker'
import { handleDeepLink } from '@/features/contacts/importLinks'
import { autoConnect, loadCachedContacts } from '@/lib/session'
import { loadNotes } from '@/store/notes'
import { startTracker } from '@/lib/tracker'
import { startSensorLogger } from '@/lib/sensorLogger'
import { useMesh } from '@/store/mesh'
import { useSettings } from '@/store/settings'
import { useUi } from '@/store/ui'
import { db } from '@/lib/db'

/** Just under a phone screen's 3.5rem header. */
const PHONE_TOAST_TOP = 'calc(env(safe-area-inset-top) + 4rem)'

export default function App() {
  useApplyTheme()
  const view = useUi((s) => s.view)
  const mobile = useIsMobile()
  // On a phone an open chat takes the whole screen, with a back button in its header.
  const chatOpen = useUi((s) => s.view === 'chats' && !!s.activeConv)
  const bars = mobile && !chatOpen
  usePhoneBack()

  useEffect(() => {
    void loadNotes()
    startTracker()
    startSensorLogger()
    // Show the last radio's saved history straight away, then try to reconnect.
    void (async () => {
      const last = await db.conversations.orderBy('[deviceKey+lastMessageAt]').last()
      if (last && !useMesh.getState().deviceKey) {
        useMesh.getState().set({ deviceKey: last.deviceKey })
        await loadCachedContacts(last.deviceKey)
      }
      if (useSettings.getState().lastConnection) await autoConnect()
    })()
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission()
    const offLink = window.meshcore?.app.onDeepLink((url) => {
      handleDeepLink(url).catch((e) => toast.error('Could not open link', { description: String(e?.message ?? e) }))
    })
    const offAlert = window.meshcore?.app.onAlertClick((conv) => useUi.getState().openConversation(conv))
    return () => {
      offLink?.()
      offAlert?.()
    }
  }, [])

  return (
    <TooltipProvider delayDuration={400}>
      <div className="flex h-full flex-col md:flex-row">
        {mobile ? bars && <MobileTopBar /> : <NavRail />}
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Phones show the connection in their top bar. */}
          {!mobile && <ConnectionBanner />}
          <div className="min-h-0 flex-1">
            {view === 'chats' && <ChatsView />}
            {view === 'contacts' && <ContactsView />}
            {view === 'map' && <MapView />}
            {view === 'tools' && <ToolsView />}
            {view === 'settings' && <SettingsView />}
          </div>
        </main>
        {bars && <MobileTabBar />}
      </div>
      <ConnectDialog />
      <DevicePicker />
      <PairingDialog />
      <QuickSwitcher />
      {/* On a phone, below the screen's header, so a toast never covers its back button. */}
      <Toaster
        position={mobile ? 'top-center' : 'bottom-right'}
        {...(mobile && { offset: { top: PHONE_TOAST_TOP }, mobileOffset: { top: PHONE_TOAST_TOP } })}
      />
    </TooltipProvider>
  )
}
