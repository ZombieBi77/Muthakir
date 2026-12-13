package com.muthakir.app

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.provider.Settings
import android.view.View
import androidx.activity.result.ActivityResult
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import kotlin.concurrent.thread

/** Android half of native.rs: files in and out, reminders, installing an update, system bars. */
@TauriPlugin
class NativePlugin(private val activity: Activity) : Plugin(activity) {
  private val picked get() = File(activity.cacheDir, "picked")
  private var askedNotifications = false

  init {
    // copies made for importing are only needed for a moment
    thread { picked.listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > 86_400_000 }?.forEach { it.deleteRecursively() } }
  }

  private fun ok(invoke: Invoke, yes: Boolean = true) = invoke.resolve(JSObject().put("ok", yes))

  // ── picking files ──

  /** Copies what a content: address holds into the cache under its real name. */
  private fun copyIn(uri: Uri): File? = try {
    var name: String? = null
    activity.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) name = it.getString(0) }
    val clean = (name ?: uri.lastPathSegment ?: "file").replace(Regex("[\\\\/:*?\"<>|\\x00-\\x1f]"), "-").trimStart('.').ifEmpty { "file" }.takeLast(150)
    val out = File(File(picked, System.nanoTime().toString()).apply { mkdirs() }, clean)
    activity.contentResolver.openInputStream(uri)!!.use { i -> out.outputStream().use { i.copyTo(it) } }
    out
  } catch (e: Exception) {
    null
  }

  private fun paths(files: List<File>) = JSObject().put("paths", JSArray.from(files.map { it.absolutePath }.toTypedArray()))

  @Command
  fun pickFiles(invoke: Invoke) {
    val a = invoke.getArgs()
    val mimes = a.getJSONArray("mimes").let { m -> Array(m.length()) { m.getString(it) } }
    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
      addCategory(Intent.CATEGORY_OPENABLE)
      type = if (mimes.size == 1) mimes[0] else "*/*"
      if (mimes.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, mimes)
      putExtra(Intent.EXTRA_ALLOW_MULTIPLE, a.getBoolean("multiple"))
    }
    startActivityForResult(invoke, intent, "filesPicked")
  }

  @ActivityCallback
  fun filesPicked(invoke: Invoke, result: ActivityResult) {
    val d = result.data
    val uris = if (result.resultCode != Activity.RESULT_OK || d == null) emptyList()
      else d.clipData?.let { c -> List(c.itemCount) { c.getItemAt(it).uri } } ?: listOfNotNull(d.data)
    thread { invoke.resolve(paths(uris.mapNotNull { copyIn(it) })) }
  }

  // ── saving a file where the student wants ──

  @Command
  fun saveFile(invoke: Invoke) {
    val a = invoke.getArgs()
    val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
      addCategory(Intent.CATEGORY_OPENABLE)
      type = a.getString("mime")
      putExtra(Intent.EXTRA_TITLE, a.getString("name"))
    }
    startActivityForResult(invoke, intent, "fileSaved")
  }

  @ActivityCallback
  fun fileSaved(invoke: Invoke, result: ActivityResult) {
    val uri = result.data?.data
    if (result.resultCode != Activity.RESULT_OK || uri == null) return invoke.resolve(JSObject().put("name", ""))
    val a = invoke.getArgs()
    thread {
      try {
        activity.contentResolver.openOutputStream(uri, "wt")!!.use { o -> File(a.getString("path")!!).inputStream().use { it.copyTo(o) } }
        invoke.resolve(JSObject().put("name", a.getString("name")))
      } catch (e: Exception) {
        invoke.reject(e.message ?: "save failed")
      }
    }
  }

  // ── handing a file to another app ──

  private fun share(path: String) = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", File(path))

  @Command
  fun openFile(invoke: Invoke) {
    val a = invoke.getArgs()
    try {
      val i = Intent(Intent.ACTION_VIEW).setDataAndType(share(a.getString("path")!!), a.getString("mime")).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      activity.startActivity(Intent.createChooser(i, null))
      ok(invoke)
    } catch (e: Exception) {
      ok(invoke, false)
    }
  }

  @Command
  fun installApk(invoke: Invoke) {
    if (!activity.packageManager.canRequestPackageInstalls()) {
      activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
      return ok(invoke, false)
    }
    val i = Intent(Intent.ACTION_VIEW).setDataAndType(share(invoke.getArgs().getString("path")!!), "application/vnd.android.package-archive")
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    activity.startActivity(i)
    ok(invoke)
  }

  // ── a reminder was tapped: what it should open ──

  @Command
  fun takeOpen(invoke: Invoke) {
    val t = MainActivity.openTarget ?: ""
    MainActivity.openTarget = null
    invoke.resolve(JSObject().put("target", t))
  }

  // ── files shared to us ──

  @Command
  fun takeShared(invoke: Invoke) {
    val uris = synchronized(shared) { shared.toList().also { shared.clear() } }
    thread { invoke.resolve(paths(uris.mapNotNull { copyIn(it) })) }
  }

  // ── reminders ──

  private fun askNotifications() {
    if (askedNotifications || Build.VERSION.SDK_INT < 33) return
    askedNotifications = true
    if (ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
      ActivityCompat.requestPermissions(activity, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 77)
  }

  @Command
  fun notify(invoke: Invoke) {
    val a = invoke.getArgs()
    activity.runOnUiThread { askNotifications() }
    Reminders.show(activity, (System.currentTimeMillis() % 100000).toInt() + 1000, a.getString("title") ?: "", a.getString("body") ?: "", false)
    ok(invoke)
  }

  @Command
  fun plan(invoke: Invoke) {
    val items = invoke.getArgs().getJSONArray("items")
    if (items.length() > 0) activity.runOnUiThread { askNotifications() }
    Reminders.replace(activity, items)
    ok(invoke)
  }

  @Command
  fun timer(invoke: Invoke) {
    val item = invoke.getArgs().optJSONObject("item")
    if (item != null) activity.runOnUiThread { askNotifications() }
    Reminders.timer(activity, item)
    ok(invoke)
  }

  // ── small things ──

  @Command
  fun bars(invoke: Invoke) {
    val a = invoke.getArgs()
    activity.runOnUiThread {
      try {
        activity.findViewById<View>(android.R.id.content).setBackgroundColor(Color.parseColor(a.getString("color")))
        WindowCompat.getInsetsController(activity.window, activity.window.decorView).apply {
          isAppearanceLightStatusBars = a.getBoolean("light")
          isAppearanceLightNavigationBars = a.getBoolean("light")
        }
      } catch (_: IllegalArgumentException) {
      }
    }
    ok(invoke)
  }

  @Command
  fun model(invoke: Invoke) {
    val name = Settings.Global.getString(activity.contentResolver, "device_name") ?: "${Build.MANUFACTURER} ${Build.MODEL}"
    invoke.resolve(JSObject().put("name", name))
  }

  companion object {
    /** Filled by MainActivity when another app shares something. */
    val shared = mutableListOf<Uri>()
  }
}
