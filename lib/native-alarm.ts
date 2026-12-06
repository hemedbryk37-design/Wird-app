import { isNative } from './platform'
import { parseISODate, type SavedPlan, type ScheduleEntry } from './plan'
import { DEFAULT_TONE, type ToneId } from './tones'
import { parseTime, readProgress, reminderBody, reminderTitle } from './reminders'

export { isNative }

const HORIZON_DAYS = 45
const MAX_PENDING = 120


const loadPlugin = async () => (await import('@capacitor/local-notifications')).LocalNotifications

type WirdAlarmApi = {
  schedule: (options: {
    alarms: { id: number; at: number; title: string; body: string }[]
    append?: boolean
  }) => Promise<{ scheduled: number; notificationsEnabled: boolean; firstAt: number }>
  cancelAll: () => Promise<void>
  openBatterySettings: () => Promise<void>
  stopAlarm: () => Promise<void>
}

const loadWirdAlarm = async () => {
  const { registerPlugin } = await import('@capacitor/core')
  return registerPlugin<WirdAlarmApi>('WirdAlarm')
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'string' ? e : JSON.stringify(e))

const hash = (value: string) => {
  let h = 2166136261
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 2147483000) + 1
}

const ALARM_CHANNEL = 'wird-alarm'
const TEST_ID = 987654

const channelFor = (tone: ToneId, alarm: boolean) =>
  alarm
    ? {
        id: ALARM_CHANNEL,
        name: 'منبه الورد',
        description: 'منبه الورد اليومي بأعلى أولوية',
        importance: 5 as const,
        visibility: 1 as const,
        vibration: true,
        lights: true,
        sound: 'wird_alarm.wav',
      }
    : {
        id: `wird-${tone}-normal`,
        name: `تنبيه الورد (${tone})`,
        description: 'تنبيهات الورد اليومي',
        importance: 4 as const,
        visibility: 1 as const,
        vibration: true,
        lights: true,
        ...(tone === 'custom' ? {} : { sound: `wird_${tone}.wav` }),
      }

export async function prepareNativeAlarm() {
  if (!isNative()) return
  const plugin = await loadPlugin()
  await plugin.requestPermissions()
}

export async function stopNativeAlarm() {
  if (!isNative()) return
  const alarm = await loadWirdAlarm()
  await alarm.stopAlarm().catch(() => {})
}

export async function openBatterySettings() {
  if (!isNative()) return
  const alarm = await loadWirdAlarm()
  await alarm.openBatterySettings()
}

export async function scheduleNativeAlarms(plans: SavedPlan[]) {
  if (!isNative()) return
  const plugin = await loadPlugin()
  const alarmApi = await loadWirdAlarm()
  const now = Date.now()
  const limit = now + HORIZON_DAYS * 86400000
  const items: { at: Date; plan: SavedPlan; entry: ScheduleEntry }[] = []

  for (const plan of plans) {
    const time = parseTime(plan.reminderTime)
    if (!time) continue
    const progress = readProgress(plan.id)
    for (const entry of plan.schedule) {
      if (progress[entry.index]?.done) continue
      const at = parseISODate(entry.date)
      at.setHours(time.h, time.m, 0, 0)
      if (at.getTime() > now && at.getTime() < limit) items.push({ at, plan, entry })
    }
  }
  items.sort((a, b) => a.at.getTime() - b.at.getTime())
  const chosen = items.slice(0, MAX_PENDING)
  const alarms = chosen.filter((i) => i.plan.alarmMode)
  const normals = chosen.filter((i) => !i.plan.alarmMode)

  const pending = await plugin.getPending()
  if (pending.notifications.length) {
    await plugin.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) })
  }
  if (!chosen.length) {
    await alarmApi.cancelAll().catch(() => {})
    return
  }

  const granted = await plugin.requestPermissions()
  if (granted.display !== 'granted') return

  await alarmApi
    .schedule({
      alarms: alarms.map(({ at, plan, entry }) => ({
        id: hash(`${plan.id}:${entry.index}`),
        at: at.getTime(),
        title: reminderTitle(plan),
        body: reminderBody(plan, entry),
      })),
    })
    .catch(() => {})

  if (!normals.length) return
  const channels = new Map<string, ReturnType<typeof channelFor>>()
  for (const { plan } of normals) {
    const channel = channelFor(plan.tone ?? DEFAULT_TONE, false)
    channels.set(channel.id, channel)
  }
  for (const channel of channels.values()) await plugin.createChannel(channel)

  await plugin.schedule({
    notifications: normals.map(({ at, plan, entry }) => ({
      id: hash(`${plan.id}:${entry.index}`),
      title: reminderTitle(plan),
      body: reminderBody(plan, entry),
      channelId: channelFor(plan.tone ?? DEFAULT_TONE, false).id,
      schedule: { at, allowWhileIdle: true, ...({ exact: true } as object) },
      autoCancel: true,
    })),
  })
}

export type AlarmTestResult = { ok: boolean; message: string }

const clock = (ms: number) =>
  new Date(ms).toLocaleTimeString('ar-EG-u-ca-islamic-umalqura', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

export async function testNativeAlarm(): Promise<AlarmTestResult> {
  if (!isNative()) return { ok: false, message: 'هذا الاختبار متاح داخل تطبيق أندرويد فقط.' }
  try {
    const plugin = await loadPlugin()
    const granted = await plugin.requestPermissions()
    if (granted.display !== 'granted') {
      return { ok: false, message: 'صلاحية الإشعارات غير ممنوحة. فعّلها من إعدادات الهاتف ثم أعد الاختبار.' }
    }
    const alarmApi = await loadWirdAlarm()
    const at = Date.now() + 10000
    const result = await alarmApi.schedule({
      append: true,
      alarms: [{ id: TEST_ID, at, title: 'اختبار منبه الورد', body: 'نجح المنبه الأصلي. هكذا ستصلك تنبيهات الورد.' }],
    })
    if (!result.scheduled) return { ok: false, message: 'لم تُسجَّل الجدولة في النظام.' }
    if (!result.notificationsEnabled) {
      return { ok: false, message: 'تمت الجدولة لكن الإشعارات معطّلة للتطبيق في النظام، فلن يظهر المنبه. فعّلها من إعدادات الهاتف.' }
    }
    return {
      ok: true,
      message: `تمت الجدولة بنجاح عبر AlarmManager.setAlarmClock على الساعة ${clock(result.firstAt || at)}. أغلق التطبيق تماماً وانتظر ١٠ ثوانٍ.`,
    }
  } catch (e) {
    return { ok: false, message: `تعذّرت الجدولة: ${errorText(e)}` }
  }
}
