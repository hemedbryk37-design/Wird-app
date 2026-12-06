type CapacitorGlobal = { isNativePlatform?: () => boolean; getPlatform?: () => string }

const capacitor = () =>
  typeof window === 'undefined' ? undefined : (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor

export const getPlatform = () => capacitor()?.getPlatform?.() ?? 'web'

export const isNative = () => {
  const cap = capacitor()
  if (!cap) return false
  return cap.isNativePlatform?.() === true || getPlatform() === 'android' || getPlatform() === 'ios'
}
