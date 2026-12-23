package io.github.russianranger.tsps

import android.app.Activity
import android.os.Bundle
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient

/** The server's own world panel (settings, plugins, players), on this device only. */
class PanelActivity : Activity() {
    private lateinit var panel: WebView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        panel = localWebView()
        panel.settings.useWideViewPort = true
        panel.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.url.host == "127.0.0.1") return false
                openOutside(request.url)
                return true
            }
        }
        setContentView(panel)
        fillScreen()
        panel.loadUrl(intent.getStringExtra(ADDRESS) ?: return finish())
    }

    override fun onDestroy() {
        panel.destroy()
        super.onDestroy()
    }

    companion object {
        const val ADDRESS = "address"
    }
}
