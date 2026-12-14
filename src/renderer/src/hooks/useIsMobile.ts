import { useSyncExternalStore } from 'react'

/** Phone-sized screens: below Tailwind's `md` breakpoint, matching the `md:` classes used for the desktop layout. */
const QUERY = '(max-width: 767px)'

function subscribe(onChange: () => void) {
  const mq = window.matchMedia(QUERY)
  mq.addEventListener('change', onChange)
  return () => mq.removeEventListener('change', onChange)
}

export const isMobile = () => window.matchMedia(QUERY).matches

/** True on phone-sized screens. Follows the window as it's resized or rotated. */
export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, isMobile)
}
