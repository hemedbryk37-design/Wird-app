import { stopNativeAlarm } from './native-alarm'

let webStop: (() => void) | null = null

export const registerWebAlarmStop = (stop: (() => void) | null) => {
  webStop = stop
}

export async function stopAllAlarms() {
  webStop?.()
  await stopNativeAlarm()
}
