package com.muthakir.app

import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override val handleBackNavigation = false // Back closes the topmost window of the app first (mobile.js)

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    if (savedInstanceState == null) { keepShared(intent); keepOpen(intent) }
    val root = findViewById<View>(android.R.id.content)
    root.setBackgroundColor(Color.parseColor("#12141f"))
    // keep clear of the status bar, the navigation bar, the camera hole and the keyboard
    ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
      val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
      v.setPadding(b.left, b.top, b.right, b.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }

  private var web: WebView? = null

  override fun onWebViewCreate(webView: WebView) {
    web = webView
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        webView.evaluateJavascript("!!(window.__back && window.__back())") { if (it != "true") moveTaskToBack(true) }
      }
    })
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    keepShared(intent)
    keepOpen(intent)
  }

  /** A tapped reminder: remember where it points; the page picks it up (window.__open). */
  private fun keepOpen(i: Intent?) {
    if (i == null) return
    val t = i.getStringExtra("open")
    if (t.isNullOrEmpty()) return
    i.removeExtra("open")
    openTarget = t
    web?.evaluateJavascript("window.__open && window.__open()", null)
  }

  /** "Share → Muthakir" from Telegram, the gallery, a browser… */
  private fun keepShared(i: Intent?) {
    if (i == null) return
    val uris: List<Uri> = when (i.action) {
      Intent.ACTION_SEND -> listOfNotNull(if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java) else @Suppress("DEPRECATION") i.getParcelableExtra(Intent.EXTRA_STREAM))
      Intent.ACTION_SEND_MULTIPLE -> (if (Build.VERSION.SDK_INT >= 33) i.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java) else @Suppress("DEPRECATION") i.getParcelableArrayListExtra(Intent.EXTRA_STREAM)) ?: emptyList()
      else -> emptyList()
    }
    // only addresses other apps hand out; never our own files
    val ok = uris.filter { it.scheme == "content" && it.authority != "$packageName.fileprovider" }
    if (ok.isEmpty()) return
    synchronized(NativePlugin.shared) { NativePlugin.shared.addAll(ok) }
    web?.evaluateJavascript("window.__shared && window.__shared()", null) // the app was already on screen
  }

  override fun onResume() {
    super.onResume()
    onScreen = true
  }

  override fun onPause() {
    onScreen = false
    super.onPause()
  }

  companion object {
    @Volatile var onScreen = false
    @Volatile var openTarget: String? = null
  }
}
