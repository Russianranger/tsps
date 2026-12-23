package io.github.russianranger.tsps

import android.content.Context
import android.view.MotionEvent
import org.json.JSONObject

/** What a button of the controller does. */
sealed interface Action {
    data class Click(val button: Int) : Action
    data class Wheel(val notches: Float) : Action
    data class Type(val key: Key, val repeats: Boolean = false) : Action

    /** Something the screen does itself. */
    class Do(val run: () -> Unit) : Action
}

/**
 * The game's controls: assets/controls.json lists everything a button can do and what each does to begin with, for this
 * class as for the launcher's Controls screen. A player's changes are kept in the settings.
 */
class Controls(private val catalog: JSONObject) {
    constructor(context: Context) : this(JSONObject(context.assets.open("controls.json").bufferedReader().use { it.readText() }))

    private val actions: Map<String, JSONObject> = buildMap {
        val groups = catalog.getJSONObject("groups")
        for (group in groups.keys()) {
            val entries = groups.getJSONObject(group)
            for (id in entries.keys()) put(id, entries.getJSONObject(id))
        }
    }

    /** `chosen` completed with the defaults. What this version does not know, or no longer, is left out. */
    fun complete(chosen: JSONObject?): JSONObject {
        val buttons = JSONObject()
        val defaults = catalog.getJSONObject("defaults")
        for (button in PadButton.entries) {
            val name = button.name.lowercase()
            val wanted = chosen?.optJSONObject("buttons")?.optString(name)
            buttons.put(name, if (wanted != null && wanted in actions) wanted else defaults.getString(name))
        }
        return JSONObject()
            .put("buttons", buttons)
            .put("cursorSpeed", chosen?.optDouble("cursorSpeed", 1.0) ?: 1.0)
            .put("cameraSpeed", chosen?.optDouble("cameraSpeed", 1.0) ?: 1.0)
            .put("invertCamera", chosen?.optBoolean("invertCamera") ?: false)
    }

    /** What the buttons do. `app` is asked for what only the screen can do. */
    fun bindings(controls: JSONObject, app: (String) -> (() -> Unit)?): Map<PadButton, Action> = buildMap {
        val buttons = controls.getJSONObject("buttons")
        for (button in PadButton.entries) {
            action(actions[buttons.getString(button.name.lowercase())] ?: continue, app)?.let { put(button, it) }
        }
    }

    private fun action(entry: JSONObject, app: (String) -> (() -> Unit)?): Action? = when {
        entry.has("mouse") -> Action.Click(MOUSE_BUTTONS.getValue(entry.getString("mouse")))
        entry.has("wheel") -> Action.Wheel(entry.getInt("wheel").toFloat())
        entry.has("key") -> Action.Type(Key(entry.getInt("key"), entry.optInt("scan"), entry.optBoolean("ctrl")), entry.optBoolean("repeats"))
        entry.has("app") -> app(entry.getString("app"))?.let { Action.Do(it) }
        else -> null
    }

    private companion object {
        val MOUSE_BUTTONS = mapOf("left" to MotionEvent.BUTTON_PRIMARY, "right" to MotionEvent.BUTTON_SECONDARY, "middle" to MotionEvent.BUTTON_TERTIARY)
    }
}
