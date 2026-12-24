package io.github.russianranger.tsps

import android.content.Context
import org.json.JSONObject
import java.security.SecureRandom

/** What the player chose, kept on the device. The launcher owns it; the world gets a copy when it starts. */
class Settings(context: Context) {
    private val controls = Controls(context)
    private val store = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    fun read(): JSONObject {
        val saved = JSONObject(store.getString("json", "{}") ?: "{}")
        saved.remove("population")?.let { saved.put("townsfolk", it) } // its name when there was only one kind of bot
        val settings = defaults()
        for (key in saved.keys()) settings.put(key, saved.get(key))
        settings.put("controls", controls.complete(settings.optJSONObject("controls")))
        if (!settings.has("password")) return write(settings.put("password", secret(12)))
        return settings
    }

    /** Changes the settings `patch` names and ignores what it does not know. */
    fun update(patch: JSONObject): JSONObject {
        val settings = read()
        for (key in patch.keys()) if (key in EDITABLE) settings.put(key, patch.get(key))
        settings.put("controls", controls.complete(settings.optJSONObject("controls")))
        if (!NAME.matches(settings.getString("character"))) throw IllegalArgumentException("A name is 1 to 12 letters, digits or spaces")
        return write(settings)
    }

    private fun write(settings: JSONObject): JSONObject {
        store.edit().putString("json", settings.toString()).apply()
        return settings
    }

    private fun defaults() = JSONObject()
        .put("character", "Wayfarer")
        .put("ownerPowers", true)
        .put("tutorial", false)
        .put("townsfolk", 25)
        .put("hunters", 25)
        .put("pkers", 25)
        .put("xpRate", 1)
        .put("heapMb", 1536) // the world alone needs some 760; with 1024 it dies before 100 bots

    companion object {
        private val EDITABLE = setOf("character", "ownerPowers", "tutorial", "townsfolk", "hunters", "pkers", "xpRate", "heapMb", "controls")
        private val NAME = Regex("[A-Za-z0-9][A-Za-z0-9 _-]{0,11}")
        private const val LETTERS = "abcdefghjkmnpqrstuvwxyz23456789"

        /** A random word nobody has to type: the character's password, or the key of the world panel. */
        fun secret(length: Int): String {
            val random = SecureRandom()
            return String(CharArray(length) { LETTERS[random.nextInt(LETTERS.length)] })
        }
    }
}
