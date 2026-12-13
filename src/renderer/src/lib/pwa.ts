import { toast } from 'sonner'
import { registerSW } from 'virtual:pwa-register'
import { create } from 'zustand'
import { useUi } from '@/store/ui'

/** Web app only: the browser's install offer, kept until used so Settings can show an Install button. */
export const useInstall = create<{ prompt: BeforeInstallPromptEvent | null }>(() => ({ prompt: null }))

export async function installApp() {
  const prompt = useInstall.getState().prompt
  if (!prompt) return
  await prompt.prompt()
  const { outcome } = await prompt.userChoice
  if (outcome === 'accepted') useInstall.setState({ prompt: null })
}

const UPDATE_CHECK_MS = 60 * 60 * 1000

/** Registers the service worker (a no-op in the Electron build) and wires install, update and notification clicks. */
export function registerPwa() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    useInstall.setState({ prompt: e })
  })
  window.addEventListener('appinstalled', () => useInstall.setState({ prompt: null }))

  // Clicks on notifications shown by the service worker (see public/sw-notifications.js).
  navigator.serviceWorker?.addEventListener('message', (e: MessageEvent) => {
    if (e.data?.type === 'open-conversation' && typeof e.data.conv === 'string') useUi.getState().openConversation(e.data.conv)
  })

  const update = registerSW({
    onNeedRefresh() {
      toast('Update ready', {
        id: 'pwa-update',
        description: 'Reload to use the new version.',
        duration: Infinity,
        action: { label: 'Reload', onClick: () => void update(true) },
      })
    },
    // The app stays open for days next to a radio, so look for new versions now and then.
    onRegisteredSW(_url, registration) {
      if (registration) setInterval(() => void registration.update().catch(() => {}), UPDATE_CHECK_MS)
    },
  })
}
