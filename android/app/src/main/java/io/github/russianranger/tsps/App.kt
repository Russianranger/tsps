package io.github.russianranger.tsps

import android.app.Application
import android.webkit.WebView

/**
 * The app has three processes: the launcher, the game (`:game`) and the world (`:world`, which starts Node.js as a
 * fourth). All web views of one process share a renderer, and loading the game keeps its main thread busy for seconds;
 * apart, the launcher stays awake meanwhile, and neither can take the other down.
 */
class App : Application() {
    override fun onCreate() {
        super.onCreate()
        // Two processes may not share a web view's files.
        if (getProcessName() == "$packageName:game") WebView.setDataDirectorySuffix("game")
    }
}
