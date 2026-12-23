package io.github.russianranger.tsps

import android.os.Bundle
import android.view.MotionEvent
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient

/** The server's own world panel (settings, plugins, players), on this device only. */
class PanelActivity : PageActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        page.settings.useWideViewPort = true
        page.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.url.host == "127.0.0.1") return false
                openOutside(request.url)
                return true
            }
        }
        controller.bindings = mapOf(
            PadButton.R2 to Action.Click(MotionEvent.BUTTON_PRIMARY),
            PadButton.L2 to Action.Click(MotionEvent.BUTTON_SECONDARY),
            PadButton.A to Action.Click(MotionEvent.BUTTON_PRIMARY),
            PadButton.B to Action.Do(::finish),
            PadButton.UP to Action.Wheel(1f),
            PadButton.DOWN to Action.Wheel(-1f),
            PadButton.R1 to Action.Wheel(1f),
            PadButton.L1 to Action.Wheel(-1f),
        )
        page.loadUrl(intent.getStringExtra(ADDRESS) ?: return finish())
    }

    companion object {
        const val ADDRESS = "address"
    }
}
