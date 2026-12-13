/// <reference types="vite-plugin-pwa/client" />

/** package.json version, set at build time (electron.vite.config.mts). */
declare const __APP_VERSION__: string

/** Chromium's install prompt event; not yet in TypeScript's DOM types. */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

interface WindowEventMap {
  beforeinstallprompt: BeforeInstallPromptEvent
}
