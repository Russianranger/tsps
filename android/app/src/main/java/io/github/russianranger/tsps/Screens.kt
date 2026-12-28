package io.github.russianranger.tsps

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager
import android.webkit.WebView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

/** The whole screen, cutout included; a swipe from the edge brings the system bars back for a moment. */
fun Window.fillScreen() {
    WindowCompat.setDecorFitsSystemWindows(this, false)
    attributes = attributes.apply {
        layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
    }
    WindowInsetsControllerCompat(this, decorView).apply {
        systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        hide(WindowInsetsCompat.Type.systemBars())
    }
}

/** A web view for the app's own pages and those of the world on this device. */
@SuppressLint("SetJavaScriptEnabled")
fun Context.localWebView(): WebView {
    WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
    return WebView(this).apply {
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.textZoom = 100
        settings.setSupportZoom(false)
        isVerticalScrollBarEnabled = false
        isHorizontalScrollBarEnabled = false
        overScrollMode = WebView.OVER_SCROLL_NEVER
        // Android marks what has the focus once a D-pad or a keyboard is used: here a white veil over the whole page, which marks its own.
        defaultFocusHighlightEnabled = false
    }
}

/** Off the screen first: a web view must not be destroyed while it is still shown. */
fun WebView.discard() {
    (parent as? ViewGroup)?.removeView(this)
    destroy()
}

/** A link that leaves the app goes to the browser. */
fun Activity.openOutside(address: Uri) {
    if (address.scheme != "https") return
    try {
        startActivity(Intent(Intent.ACTION_VIEW, address))
    } catch (_: ActivityNotFoundException) {
        // A device without a browser; there is nowhere to send them.
    }
}
