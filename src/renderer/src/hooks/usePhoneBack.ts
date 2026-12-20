import { useEffect } from 'react'
import { backStep } from '@/lib/backStep'
import { useUi } from '@/store/ui'
import { canGoBackAPage, goBackAPage, usePageTrails } from '@/store/pageTrails'
import { useIsMobile } from './useIsMobile'

/** Open dialogs, menus and pickers close before the screen under them. */
const OVERLAY = ['dialog', 'alertdialog', 'menu', 'listbox'].map((r) => `[role=${r}][data-state=open]`).join(',')

/**
 * Makes a phone's back button or gesture go back a screen instead of leaving the app. The app keeps no history of its
 * own, so while there is something to go back from, one entry of ours sits on top of the browser's: going back pops it,
 * goes back a page or closes the innermost screen (see backStep), and puts it back if there is more to go back from.
 */
export function usePhoneBack() {
  const mobile = useIsMobile()
  useEffect(() => {
    if (!mobile) return
    let guarded = false
    /** The next popstate is our own history.back(), not the user's. */
    let ours = false

    const sync = () => {
      const more = backStep(useUi.getState(), canGoBackAPage()) !== null
      if (more && !guarded) {
        history.pushState({ meshcoreBack: true }, '')
        guarded = true
      } else if (!more && guarded) {
        // Closed with the app's own back button: take our entry off again, so the next back leaves the app.
        guarded = false
        ours = true
        history.back()
      }
    }

    const onPop = () => {
      if (ours) {
        ours = false
        return
      }
      guarded = false
      if (document.querySelector(OVERLAY)) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        sync()
        return
      }
      const step = backStep(useUi.getState(), canGoBackAPage())
      // Either change runs sync, which puts our entry back if there is still more to close.
      if (step === 'page') goBackAPage()
      else if (step) useUi.getState().set(step)
      else sync()
    }

    sync()
    const unsubscribe = useUi.subscribe(sync)
    const unsubscribePages = usePageTrails.subscribe(sync)
    window.addEventListener('popstate', onPop)
    return () => {
      unsubscribe()
      unsubscribePages()
      window.removeEventListener('popstate', onPop)
    }
  }, [mobile])
}
