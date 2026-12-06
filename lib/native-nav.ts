import { isNative } from './platform'
import { stopAllAlarms } from './alarm-control'

export async function exitApplication() {
  await stopAllAlarms().catch(() => {})
  if (!isNative()) {
    window.close()
    return
  }
  const { App } = await import('@capacitor/app')
  await App.exitApp()
}

export function onBackButton(handler: () => void) {
  if (!isNative()) return () => {}
  let remove: (() => void) | null = null
  let cancelled = false
  import('@capacitor/app')
    .then(async ({ App }) => {
      const listener = await App.addListener('backButton', () => handler())
      if (cancelled) void listener.remove()
      else remove = () => void listener.remove()
    })
    .catch(() => {})
  return () => {
    cancelled = true
    remove?.()
  }
}
