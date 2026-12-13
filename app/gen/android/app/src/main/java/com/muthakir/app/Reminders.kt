package com.muthakir.app

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject

/** Reminders that fire while the app is closed. The list is worked out in Rust (plan_loop). */
object Reminders {
  private const val QUIET = "reminders"
  private const val ALARM = "alarm"

  private fun prefs(c: Context) = c.getSharedPreferences("reminders", Context.MODE_PRIVATE)
  private fun saved(c: Context, key: String) = JSONArray(prefs(c).getString(key, "[]"))

  private fun intent(c: Context, id: Int, item: JSONObject? = null): PendingIntent {
    val i = Intent(c, ReminderReceiver::class.java).setAction("com.muthakir.app.REMIND")
    if (item != null) i.putExtra("item", item.toString())
    return PendingIntent.getBroadcast(c, id, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun set(c: Context, item: JSONObject) {
    val at = item.getLong("at")
    if (at <= System.currentTimeMillis()) return
    val am = c.getSystemService(AlarmManager::class.java)
    val pi = intent(c, item.getInt("id"), item)
    if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
    else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
  }

  private fun swap(c: Context, key: String, items: JSONArray) {
    val am = c.getSystemService(AlarmManager::class.java)
    saved(c, key).let { old -> for (k in 0 until old.length()) am.cancel(intent(c, old.getJSONObject(k).getInt("id"))) }
    prefs(c).edit().putString(key, items.toString()).apply()
    for (k in 0 until items.length()) set(c, items.getJSONObject(k))
  }

  fun replace(c: Context, items: JSONArray) = swap(c, "plan", items)
  fun timer(c: Context, item: JSONObject?) = swap(c, "timer", JSONArray().apply { if (item != null) put(item) })

  /** Alarms are forgotten when the phone restarts or the app is updated. */
  fun again(c: Context) = listOf("plan", "timer").forEach { key -> saved(c, key).let { a -> for (k in 0 until a.length()) set(c, a.getJSONObject(k)) } }

  private fun channels(c: Context) {
    val nm = c.getSystemService(NotificationManager::class.java)
    nm.createNotificationChannel(NotificationChannel(QUIET, "التذكيرات", NotificationManager.IMPORTANCE_HIGH))
    nm.createNotificationChannel(NotificationChannel(ALARM, "المنبه", NotificationManager.IMPORTANCE_HIGH).apply {
      setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM), AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build())
      enableVibration(true)
      vibrationPattern = longArrayOf(0, 600, 400, 600, 400, 600)
    })
  }

  fun show(c: Context, id: Int, title: String, body: String, ring: Boolean, open: String = "") {
    if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
    channels(c)
    // tapping it opens the app right where the reminder points (a lecture, a subject, the timer)
    val tap = Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra("open", open)
    val pi = PendingIntent.getActivity(c, id, tap, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    val n = NotificationCompat.Builder(c, if (ring) ALARM else QUIET)
      .setSmallIcon(R.drawable.ic_notify)
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setCategory(if (ring) NotificationCompat.CATEGORY_ALARM else NotificationCompat.CATEGORY_REMINDER)
      .setContentIntent(pi)
      .setAutoCancel(true)
      .build()
    NotificationManagerCompat.from(c).notify(id, n)
  }
}

class ReminderReceiver : BroadcastReceiver() {
  override fun onReceive(c: Context, i: Intent) {
    val raw = i.getStringExtra("item") ?: return
    val item = JSONObject(raw)
    // with the app on screen the ringing window is already there
    if (item.optBoolean("ring") && MainActivity.onScreen) return
    Reminders.show(c, item.getInt("id"), item.getString("title"), item.getString("body"), item.optBoolean("ring"), item.optString("open"))
  }
}

class BootReceiver : BroadcastReceiver() {
  override fun onReceive(c: Context, i: Intent) {
    if (i.action == Intent.ACTION_BOOT_COMPLETED || i.action == Intent.ACTION_MY_PACKAGE_REPLACED) Reminders.again(c)
  }
}
