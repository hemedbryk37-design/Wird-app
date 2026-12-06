import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync, inflateSync } from 'node:zlib'

const main = 'android/app/src/main'
const res = `${main}/res`

if (!existsSync(main)) {
  console.error('مجلد android غير موجود. نفّذ: pnpm cap:add')
  process.exit(1)
}

const SAMPLE_RATE = 22050

function alarmWav(seconds) {
  const total = SAMPLE_RATE * seconds
  const pcm = new Int16Array(total)
  const period = 1.6
  const beeps = 4
  for (let i = 0; i < total; i++) {
    const t = i / SAMPLE_RATE
    const local = t % period
    const slot = Math.floor(local / 0.25)
    const within = local - slot * 0.25
    if (slot >= beeps || within > 0.18) continue
    const freq = slot % 2 === 0 ? 988 : 1319
    const env = Math.min(1, within / 0.008, (0.18 - within) / 0.012)
    const phase = 2 * Math.PI * freq * t
    const wave = Math.sin(phase) + 0.35 * Math.sin(3 * phase) + 0.15 * Math.sin(5 * phase)
    pcm[i] = Math.round(Math.max(-1, Math.min(1, (wave / 1.5) * env * 1.1)) * 0.9 * 32767)
  }
  const data = Buffer.from(pcm.buffer)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(SAMPLE_RATE, 24)
  header.writeUInt32LE(SAMPLE_RATE * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(data.length, 40)
  return Buffer.concat([header, data])
}

const raw = `${res}/raw`
mkdirSync(raw, { recursive: true })
if (existsSync('android-assets/raw')) {
  for (const file of readdirSync('android-assets/raw')) cpSync(`android-assets/raw/${file}`, `${raw}/${file}`)
}
writeFileSync(`${raw}/wird_alarm.wav`, alarmWav(24))

const JAVA_SOURCES = {
  'MainActivity.java': `package com.wird.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(WirdAlarmPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
`,
  'WirdAlarmScheduler.java': `package com.wird.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONObject;

public class WirdAlarmScheduler {
    static final String PREFS = "wird_alarms";
    static final String KEY = "list";
    static final String ACTION = "com.wird.app.WIRD_ALARM";

    private static PendingIntent receiverIntent(Context c, int id, String title, String body, int flags) {
        Intent i = new Intent(c, WirdAlarmReceiver.class).setAction(ACTION);
        i.putExtra("id", id);
        i.putExtra("title", title);
        i.putExtra("body", body);
        return PendingIntent.getBroadcast(c, id, i, flags | PendingIntent.FLAG_IMMUTABLE);
    }

    static void scheduleOne(Context c, int id, long at, String title, String body) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        Intent show = new Intent(c, MainActivity.class);
        PendingIntent showPi = PendingIntent.getActivity(c, id, show, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent op = receiverIntent(c, id, title, body, PendingIntent.FLAG_UPDATE_CURRENT);
        am.setAlarmClock(new AlarmManager.AlarmClockInfo(at, showPi), op);
    }

    static void cancelOne(Context c, int id) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        PendingIntent pi = receiverIntent(c, id, "", "", PendingIntent.FLAG_NO_CREATE);
        if (pi != null) {
            am.cancel(pi);
            pi.cancel();
        }
    }

    private static JSONArray load(Context c) {
        SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        try {
            return new JSONArray(p.getString(KEY, "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    private static void save(Context c, JSONArray list) {
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, list.toString()).apply();
    }

    static void apply(Context c, JSONArray incoming, boolean append) throws Exception {
        JSONArray current = load(c);
        JSONArray next = new JSONArray();
        if (append) {
            for (int i = 0; i < current.length(); i++) {
                JSONObject o = current.getJSONObject(i);
                boolean replaced = false;
                for (int k = 0; k < incoming.length(); k++) {
                    if (incoming.getJSONObject(k).getInt("id") == o.getInt("id")) replaced = true;
                }
                if (!replaced) next.put(o);
            }
        } else {
            for (int i = 0; i < current.length(); i++) cancelOne(c, current.getJSONObject(i).getInt("id"));
        }
        long now = System.currentTimeMillis();
        for (int i = 0; i < incoming.length(); i++) {
            JSONObject o = incoming.getJSONObject(i);
            if (o.getLong("at") <= now) continue;
            scheduleOne(c, o.getInt("id"), o.getLong("at"), o.optString("title", ""), o.optString("body", ""));
            next.put(o);
        }
        save(c, next);
    }

    static void cancelAll(Context c) {
        JSONArray current = load(c);
        for (int i = 0; i < current.length(); i++) {
            try {
                cancelOne(c, current.getJSONObject(i).getInt("id"));
            } catch (Exception ignored) {
            }
        }
        save(c, new JSONArray());
    }

    static void remove(Context c, int id) {
        JSONArray current = load(c);
        JSONArray next = new JSONArray();
        for (int i = 0; i < current.length(); i++) {
            try {
                JSONObject o = current.getJSONObject(i);
                if (o.getInt("id") != id) next.put(o);
            } catch (Exception ignored) {
            }
        }
        save(c, next);
    }

    static void restore(Context c) {
        JSONArray current = load(c);
        JSONArray next = new JSONArray();
        long now = System.currentTimeMillis();
        for (int i = 0; i < current.length(); i++) {
            try {
                JSONObject o = current.getJSONObject(i);
                if (o.getLong("at") > now) {
                    scheduleOne(c, o.getInt("id"), o.getLong("at"), o.optString("title", ""), o.optString("body", ""));
                    next.put(o);
                }
            } catch (Exception ignored) {
            }
        }
        save(c, next);
    }
}
`,
  'WirdAlarmReceiver.java': `package com.wird.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

public class WirdAlarmReceiver extends BroadcastReceiver {
    static final String FALLBACK_CHANNEL = "wird_alarm_native";

    @Override
    public void onReceive(Context c, Intent intent) {
        int id = intent.getIntExtra("id", 1);
        String title = intent.getStringExtra("title");
        String body = intent.getStringExtra("body");
        if (title == null) title = "حان وقت الورد";
        if (body == null) body = "";

        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        PowerManager.WakeLock wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "wird:receiver");
        wl.acquire(10000);

        WirdAlarmScheduler.remove(c, id);

        try {
            Intent service = new Intent(c, WirdAlarmService.class);
            service.putExtra("id", id);
            service.putExtra("title", title);
            service.putExtra("body", body);
            ContextCompat.startForegroundService(c, service);
        } catch (Exception e) {
            fallback(c, id, title, body);
        }
    }

    private void fallback(Context c, int id, String title, String body) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        Uri sound = Uri.parse("android.resource://" + c.getPackageName() + "/raw/wird_alarm");
        long[] pattern = new long[] {0, 700, 300, 700, 300, 700, 300, 700};

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = nm.getNotificationChannel(FALLBACK_CHANNEL);
            if (ch == null) {
                ch = new NotificationChannel(FALLBACK_CHANNEL, "منبه الورد", NotificationManager.IMPORTANCE_HIGH);
                AudioAttributes aa = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build();
                ch.setSound(sound, aa);
                ch.enableVibration(true);
                ch.setVibrationPattern(pattern);
                ch.setBypassDnd(true);
                ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                nm.createNotificationChannel(ch);
            }
        }

        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(c, id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        NotificationCompat.Builder b = new NotificationCompat.Builder(c, FALLBACK_CHANNEL)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle(title)
                .setContentText(body)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setAutoCancel(true)
                .setContentIntent(pi)
                .setFullScreenIntent(pi, true);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            b.setSound(sound, AudioManager.STREAM_ALARM).setVibrate(pattern);
        }
        nm.notify(id, b.build());
    }
}
`,
  'WirdAlarmService.java': `package com.wird.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.content.res.AssetFileDescriptor;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;

public class WirdAlarmService extends Service {
    static final String ACTION_STOP = "com.wird.app.STOP_ALARM";
    static final String CHANNEL = "wird_alarm_play";
    static final long PLAY_MS = 20000;

    private MediaPlayer player;
    private PowerManager.WakeLock wakeLock;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private int currentId = 1;
    private String currentTitle = "حان وقت الورد";
    private String currentBody = "";

    private final Runnable finish = new Runnable() {
        @Override
        public void run() {
            endPlayback(false);
        }
    };

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            endPlayback(true);
            return START_NOT_STICKY;
        }
        if (intent != null) {
            currentId = intent.getIntExtra("id", 1);
            String t = intent.getStringExtra("title");
            String b = intent.getStringExtra("body");
            if (t != null) currentTitle = t;
            if (b != null) currentBody = b;
        }

        Notification n = buildNotification(true);
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(currentId, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(currentId, n);
        }

        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (wakeLock == null) wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "wird:alarm-play");
        if (!wakeLock.isHeld()) wakeLock.acquire(PLAY_MS + 5000);

        startSound();
        handler.removeCallbacks(finish);
        handler.postDelayed(finish, PLAY_MS);
        return START_NOT_STICKY;
    }

    private void startSound() {
        releasePlayer();
        try {
            player = new MediaPlayer();
            player.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build());
            AssetFileDescriptor afd = getResources().openRawResourceFd(R.raw.wird_alarm);
            player.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
            afd.close();
            player.setLooping(true);
            player.prepare();
            player.start();
        } catch (Exception e) {
            releasePlayer();
        }
    }

    private void releasePlayer() {
        if (player != null) {
            try {
                player.stop();
            } catch (Exception ignored) {
            }
            player.release();
            player = null;
        }
    }

    private void endPlayback(boolean remove) {
        handler.removeCallbacks(finish);
        releasePlayer();
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        if (remove) {
            stopForeground(true);
        } else {
            stopForeground(false);
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            nm.notify(currentId, buildNotification(false));
        }
        stopSelf();
    }

    private Notification buildNotification(boolean playing) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "تشغيل منبه الورد", NotificationManager.IMPORTANCE_HIGH);
            ch.setSound(null, null);
            ch.enableVibration(true);
            ch.setVibrationPattern(new long[] {0, 700, 300, 700, 300, 700});
            ch.setBypassDnd(true);
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }

        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPi = PendingIntent.getActivity(this, currentId, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle(currentTitle)
                .setContentText(currentBody)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(currentBody))
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setContentIntent(openPi)
                .setFullScreenIntent(openPi, true);

        if (playing) {
            Intent stop = new Intent(this, WirdAlarmService.class).setAction(ACTION_STOP);
            PendingIntent stopPi = PendingIntent.getService(this, currentId, stop, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            b.setOngoing(true).addAction(android.R.drawable.ic_menu_close_clear_cancel, "إيقاف المنبه", stopPi);
        } else {
            b.setOngoing(false).setAutoCancel(true);
        }
        return b.build();
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(finish);
        releasePlayer();
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        super.onDestroy();
    }
}
`,
  'WirdBootReceiver.java': `package com.wird.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class WirdBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        WirdAlarmScheduler.restore(c);
    }
}
`,
  'WirdAlarmPlugin.java': `package com.wird.app;

import android.content.Context;
import android.content.Intent;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;

@CapacitorPlugin(name = "WirdAlarm")
public class WirdAlarmPlugin extends Plugin {

    @PluginMethod
    public void schedule(PluginCall call) {
        try {
            Context c = getContext();
            JSArray arr = call.getArray("alarms", new JSArray());
            boolean append = Boolean.TRUE.equals(call.getBoolean("append", false));
            JSONArray list = new JSONArray();
            for (int i = 0; i < arr.length(); i++) list.put(arr.getJSONObject(i));
            WirdAlarmScheduler.apply(c, list, append);
            JSObject r = new JSObject();
            r.put("scheduled", list.length());
            r.put("notificationsEnabled", NotificationManagerCompat.from(c).areNotificationsEnabled());
            r.put("firstAt", list.length() > 0 ? list.getJSONObject(0).optLong("at") : 0);
            call.resolve(r);
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? e.toString() : e.getMessage());
        }
    }

    @PluginMethod
    public void cancelAll(PluginCall call) {
        try {
            WirdAlarmScheduler.cancelAll(getContext());
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? e.toString() : e.getMessage());
        }
    }

    @PluginMethod
    public void stopAlarm(PluginCall call) {
        try {
            Context c = getContext();
            Intent i = new Intent(c, WirdAlarmService.class).setAction(WirdAlarmService.ACTION_STOP);
            c.startService(i);
            call.resolve();
        } catch (Exception e) {
            call.resolve();
        }
    }

    @PluginMethod
    public void openBatterySettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? e.toString() : e.getMessage());
        }
    }
}
`,
}

const javaDir = `${main}/java/com/wird/app`
mkdirSync(javaDir, { recursive: true })
for (const [name, source] of Object.entries(JAVA_SOURCES)) writeFileSync(`${javaDir}/${name}`, source)

const manifestPath = `${main}/AndroidManifest.xml`
let manifest = readFileSync(manifestPath, 'utf8')
const permissions = [
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.USE_EXACT_ALARM',
  'android.permission.USE_FULL_SCREEN_INTENT',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
  'android.permission.WAKE_LOCK',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.VIBRATE',
]
const missing = permissions.filter((p) => !manifest.includes(`"${p}"`))
if (missing.length) {
  const lines = missing.map((p) => `    <uses-permission android:name="${p}" />`).join('\n')
  manifest = manifest.replace('</manifest>', `${lines}\n</manifest>`)
  writeFileSync(manifestPath, manifest)
}

const components = [
  ['.WirdAlarmReceiver', '        <receiver android:name=".WirdAlarmReceiver" android:exported="false" />'],
  [
    '.WirdAlarmService',
    '        <service android:name=".WirdAlarmService" android:exported="false" android:foregroundServiceType="mediaPlayback" />',
  ],
  [
    '.WirdBootReceiver',
    [
      '        <receiver android:name=".WirdBootReceiver" android:exported="true">',
      '            <intent-filter>',
      '                <action android:name="android.intent.action.BOOT_COMPLETED" />',
      '                <action android:name="android.intent.action.QUICKBOOT_POWERON" />',
      '            </intent-filter>',
      '        </receiver>',
    ].join('\n'),
  ],
]
const toAdd = components.filter(([name]) => !manifest.includes(`"${name}"`)).map(([, xml]) => xml)
if (toAdd.length) {
  manifest = manifest.replace('</application>', `${toAdd.join('\n')}\n    </application>`)
  writeFileSync(manifestPath, manifest)
}

const gradlePath = 'android/app/build.gradle'
if (existsSync(gradlePath) && existsSync('android-assets/wird.keystore')) {
  cpSync('android-assets/wird.keystore', 'android/app/wird.keystore')
  let gradle = readFileSync(gradlePath, 'utf8')
  gradle = gradle.replace(/versionCode\s+\d+/, 'versionCode 4').replace(/versionName\s+"[^"]*"/, 'versionName "4.1"')
  if (!gradle.includes('signingConfigs.wird')) {
    const signing = [
      '    signingConfigs {',
      '        wird {',
      '            storeFile file("wird.keystore")',
      '            storePassword "wird1234"',
      '            keyAlias "wird"',
      '            keyPassword "wird1234"',
      '        }',
      '    }',
      '',
    ].join('\n')
    gradle = gradle.replace(/^(\s*)buildTypes\s*\{/m, `${signing}$1buildTypes {\n$1    debug {\n$1        signingConfig signingConfigs.wird\n$1    }`)
    gradle = gradle.replace(/(\n\s*release\s*\{)/, '$1\n            signingConfig signingConfigs.wird')
  }
  writeFileSync(gradlePath, gradle)
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

const crc32 = (buf) => {
  let c = 0xffffffff
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}

function encodePng(w, h, rgba) {
  const stride = w * 4 + 1
  const rows = Buffer.alloc(stride * h)
  for (let y = 0; y < h; y++) {
    rows[y * stride] = 0
    rgba.copy(rows, y * stride + 1, y * w * 4, (y + 1) * w * 4)
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head[8] = 8
  head[9] = 6
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function decodePng(buf) {
  let pos = 8
  let w = 0
  let h = 0
  let depth = 0
  let type = 0
  let palette = null
  let trns = null
  const parts = []
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos)
    const name = buf.toString('latin1', pos + 4, pos + 8)
    const data = buf.subarray(pos + 8, pos + 8 + len)
    if (name === 'IHDR') {
      w = data.readUInt32BE(0)
      h = data.readUInt32BE(4)
      depth = data[8]
      type = data[9]
      if (data[12] !== 0) throw new Error('PNG interlaced غير مدعوم')
    } else if (name === 'PLTE') palette = data
    else if (name === 'tRNS') trns = data
    else if (name === 'IDAT') parts.push(data)
    pos += len + 12
  }
  if (depth !== 8) throw new Error('عمق PNG غير مدعوم')
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type]
  if (!channels) throw new Error('نوع PNG غير مدعوم')
  const raw = inflateSync(Buffer.concat(parts))
  const stride = w * channels
  const pixels = Buffer.alloc(stride * h)
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)]
    for (let x = 0; x < stride; x++) {
      const cur = raw[y * (stride + 1) + 1 + x]
      const a = x >= channels ? pixels[y * stride + x - channels] : 0
      const b = y > 0 ? pixels[(y - 1) * stride + x] : 0
      const c = x >= channels && y > 0 ? pixels[(y - 1) * stride + x - channels] : 0
      let v
      if (filter === 0) v = cur
      else if (filter === 1) v = cur + a
      else if (filter === 2) v = cur + b
      else if (filter === 3) v = cur + ((a + b) >> 1)
      else {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v = cur + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)
      }
      pixels[y * stride + x] = v & 0xff
    }
  }
  const rgba = Buffer.alloc(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    let r
    let g
    let b
    let a = 255
    if (type === 6) [r, g, b, a] = [pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2], pixels[i * 4 + 3]]
    else if (type === 2) [r, g, b] = [pixels[i * 3], pixels[i * 3 + 1], pixels[i * 3 + 2]]
    else if (type === 0) r = g = b = pixels[i]
    else if (type === 4) {
      r = g = b = pixels[i * 2]
      a = pixels[i * 2 + 1]
    } else {
      const idx = pixels[i]
      ;[r, g, b] = [palette[idx * 3], palette[idx * 3 + 1], palette[idx * 3 + 2]]
      a = trns && idx < trns.length ? trns[idx] : 255
    }
    rgba[i * 4] = r
    rgba[i * 4 + 1] = g
    rgba[i * 4 + 2] = b
    rgba[i * 4 + 3] = a
  }
  return { w, h, data: rgba }
}

function resize(img, dw, dh) {
  const out = Buffer.alloc(dw * dh * 4)
  const sx = img.w / dw
  const sy = img.h / dh
  const px = (x, y) => {
    const cx = Math.min(img.w - 1, Math.max(0, x))
    const cy = Math.min(img.h - 1, Math.max(0, y))
    const i = (cy * img.w + cx) * 4
    const a = img.data[i + 3] / 255
    return [img.data[i] * a, img.data[i + 1] * a, img.data[i + 2] * a, a]
  }
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      let acc = [0, 0, 0, 0]
      if (sx > 1 || sy > 1) {
        const x0 = x * sx
        const x1 = (x + 1) * sx
        const y0 = y * sy
        const y1 = (y + 1) * sy
        let weight = 0
        for (let yy = Math.floor(y0); yy < Math.ceil(y1); yy++) {
          const wy = Math.min(yy + 1, y1) - Math.max(yy, y0)
          for (let xx = Math.floor(x0); xx < Math.ceil(x1); xx++) {
            const wx = Math.min(xx + 1, x1) - Math.max(xx, x0)
            const p = px(xx, yy)
            const wgt = wx * wy
            for (let k = 0; k < 4; k++) acc[k] += p[k] * wgt
            weight += wgt
          }
        }
        acc = acc.map((v) => v / weight)
      } else {
        const fx = (x + 0.5) * sx - 0.5
        const fy = (y + 0.5) * sy - 0.5
        const ix = Math.floor(fx)
        const iy = Math.floor(fy)
        const tx = fx - ix
        const ty = fy - iy
        const p00 = px(ix, iy)
        const p10 = px(ix + 1, iy)
        const p01 = px(ix, iy + 1)
        const p11 = px(ix + 1, iy + 1)
        for (let k = 0; k < 4; k++) {
          acc[k] = p00[k] * (1 - tx) * (1 - ty) + p10[k] * tx * (1 - ty) + p01[k] * (1 - tx) * ty + p11[k] * tx * ty
        }
      }
      const i = (y * dw + x) * 4
      const a = acc[3]
      if (a > 0) {
        out[i] = Math.round(acc[0] / a)
        out[i + 1] = Math.round(acc[1] / a)
        out[i + 2] = Math.round(acc[2] / a)
        out[i + 3] = Math.round(a * 255)
      }
    }
  }
  return { w: dw, h: dh, data: out }
}

function blit(dst, src, ox, oy) {
  for (let y = 0; y < src.h; y++) {
    const ty = y + oy
    if (ty < 0 || ty >= dst.h) continue
    for (let x = 0; x < src.w; x++) {
      const tx = x + ox
      if (tx < 0 || tx >= dst.w) continue
      const s = (y * src.w + x) * 4
      const d = (ty * dst.w + tx) * 4
      const sa = src.data[s + 3] / 255
      const da = dst.data[d + 3] / 255
      const oa = sa + da * (1 - sa)
      if (oa === 0) continue
      for (let k = 0; k < 3; k++) {
        dst.data[d + k] = Math.round((src.data[s + k] * sa + dst.data[d + k] * da * (1 - sa)) / oa)
      }
      dst.data[d + 3] = Math.round(oa * 255)
    }
  }
}

const canvas = (w, h, color) => {
  const data = Buffer.alloc(w * h * 4)
  if (color) {
    for (let i = 0; i < w * h; i++) {
      data[i * 4] = color[0]
      data[i * 4 + 1] = color[1]
      data[i * 4 + 2] = color[2]
      data[i * 4 + 3] = 255
    }
  }
  return { w, h, data }
}

function circleMask(img) {
  const r = img.w / 2
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      const dist = Math.hypot(x + 0.5 - r, y + 0.5 - r)
      const cover = Math.min(1, Math.max(0, r - dist + 0.5))
      const i = (y * img.w + x) * 4 + 3
      img.data[i] = Math.round(img.data[i] * cover)
    }
  }
  return img
}

const SOURCE = 'public/icon-512.png'
if (!existsSync(SOURCE)) {
  console.error(`ملف الشعار غير موجود: ${SOURCE}`)
  process.exit(1)
}
const logo = decodePng(readFileSync(SOURCE))
const logoFull = { ...logo, data: Buffer.from(logo.data) }

function roundedMask(img, radius, inset) {
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      const dx = Math.max(radius - (x + 0.5), 0, x + 0.5 - (img.w - radius))
      const dy = Math.max(radius - (y + 0.5), 0, y + 0.5 - (img.h - radius))
      const edge = Math.min(x + 0.5, y + 0.5, img.w - x - 0.5, img.h - y - 0.5)
      const dist = dx > 0 && dy > 0 ? radius - Math.hypot(dx, dy) : edge
      const cover = Math.min(1, Math.max(0, dist - inset + 0.5))
      const i = (y * img.w + x) * 4 + 3
      img.data[i] = Math.round(img.data[i] * cover)
    }
  }
}

roundedMask(logo, logo.w * 0.195, 2)
const greenAt = (x, y) => {
  const i = (y * logo.w + x) * 4
  return [logo.data[i], logo.data[i + 1], logo.data[i + 2]]
}
const GREEN = greenAt(Math.round(logo.w * 0.5), Math.round(logo.h * 0.12))
const hex = GREEN.map((v) => v.toString(16).padStart(2, '0')).join('')

const LEGACY = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 }
const ADAPTIVE = { mdpi: 108, hdpi: 162, xhdpi: 216, xxhdpi: 324, xxxhdpi: 432 }
const write = (path, img) => writeFileSync(path, encodePng(img.w, img.h, img.data))

for (const density of Object.keys(LEGACY)) {
  const dir = `${res}/mipmap-${density}`
  mkdirSync(dir, { recursive: true })
  const size = LEGACY[density]
  write(`${dir}/ic_launcher.png`, resize(logo, size, size))
  write(`${dir}/ic_launcher_round.png`, circleMask(resize(logoFull, size, size)))
  const full = ADAPTIVE[density]
  const layer = canvas(full, full)
  const inner = Math.round(full * 0.8)
  blit(layer, resize(logo, inner, inner), Math.round((full - inner) / 2), Math.round((full - inner) / 2))
  write(`${dir}/ic_launcher_foreground.png`, layer)
}

mkdirSync(`${res}/values`, { recursive: true })
writeFileSync(
  `${res}/values/ic_launcher_background.xml`,
  `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#${hex}</color>\n</resources>\n`,
)

function findFiles(dir, name, found = []) {
  if (!existsSync(dir)) return found
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) findFiles(path, name, found)
    else if (entry === name) found.push(path)
  }
  return found
}

for (const file of findFiles(res, 'splash.png')) {
  const head = readFileSync(file)
  const w = head.readUInt32BE(16)
  const h = head.readUInt32BE(20)
  if (!(w > 0 && h > 0)) continue
  const splash = canvas(w, h, GREEN)
  const size = Math.round(Math.min(w, h) * 0.34)
  blit(splash, resize(logo, size, size), Math.round((w - size) / 2), Math.round((h - size) / 2))
  write(file, splash)
}

console.log('تم نسخ نغمات المنبه وتوليد wird_alarm.wav، وضبط الصلاحيات، واستبدال الأيقونات بشعار التطبيق.')
