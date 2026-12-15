package dev.hermes.bot

import android.content.res.Configuration
import android.os.Bundle
import android.util.Log
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

private const val LOG_TAG = "hermes-bot"

/**
 * The webview draws edge to edge, then this activity pads it by the status bar,
 * navigation bar, display cutout, and the keyboard. Android WebView leaves
 * env(safe-area-inset-*) at 0, so CSS cannot do this. The same padding moves
 * every fixed sheet, the drawer, and the composer above the bars, including
 * landscape where the 3-button bar sits on the side.
 *
 * System bar icons follow the app theme. [SystemBarsBridge] is what the page
 * calls when the user picks light, dark, or system.
 */
class MainActivity : TauriActivity() {
  private var lightBackground = false
  private var barsChosen = false

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    installInsets()
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.addJavascriptInterface(SystemBarsBridge(this), "HermesAndroid")
    installInsets()
  }

  override fun onResume() {
    super.onResume()
    if (barsChosen) applySystemBars(lightBackground)
    installInsets()
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    if (barsChosen) applySystemBars(lightBackground)
    installInsets()
  }

  fun applySystemBars(light: Boolean) {
    lightBackground = light
    barsChosen = true
    val controller = WindowInsetsControllerCompat(window, window.decorView)
    controller.isAppearanceLightStatusBars = light
    controller.isAppearanceLightNavigationBars = light
    // Matches --bg so the strip behind the bars is the app background.
    val color = if (light) 0xFFFAFAFA.toInt() else 0xFF16181F.toInt()
    window.decorView.setBackgroundColor(color)
    findViewById<View>(android.R.id.content)?.setBackgroundColor(color)
  }

  private fun installInsets() {
    val content = findViewById<View>(android.R.id.content) ?: return
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
      )
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
      WindowInsetsCompat.CONSUMED
    }
    ViewCompat.requestApplyInsets(content)
  }

  /**
   * Starts the foreground service that keeps the gateway socket alive.
   *
   * Rust calls this from the connection thread. That thread is attached with
   * the system class loader, so it cannot name an app class. The service is
   * started here, on the main thread, where the app loader is in scope. A
   * failure is logged and swallowed: an exception on this thread would close
   * the app right after sign-in.
   */
  fun startKeepAlive() {
    runOnUiThread {
      try {
        KeepAliveService.start(this@MainActivity)
      } catch (error: Exception) {
        Log.e(LOG_TAG, "keep-alive start failed", error)
      }
    }
  }

  /** Stops the foreground service after the gateway socket is closed on purpose. */
  fun stopKeepAlive() {
    runOnUiThread {
      try {
        KeepAliveService.stop(this@MainActivity)
      } catch (error: Exception) {
        Log.e(LOG_TAG, "keep-alive stop failed", error)
      }
    }
  }
}

class SystemBarsBridge(private val activity: MainActivity) {
  @JavascriptInterface
  fun setLightBackground(light: Boolean) {
    activity.runOnUiThread { activity.applySystemBars(light) }
  }
}
