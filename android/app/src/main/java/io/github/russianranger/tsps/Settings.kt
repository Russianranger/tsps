package io.github.russianranger.tsps

import android.content.Context
import org.json.JSONObject
import java.security.SecureRandom

/** What the player chose, kept on the device. The launcher owns it; the world gets a copy when it starts. */
class Settings(private val context: Context) {
    private val controls = Controls(context)
    private val store = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    fun read(): JSONObject {
        val saved = JSONObject(store.getString("json", "{}") ?: "{}")
        carryOver(saved)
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

    /** Takes over those of a backup, the password of its characters too. What suits another model of device stays there. */
    fun restore(saved: JSONObject, sameModel: Boolean): JSONObject {
        val settings = read()
        for (key in saved.keys()) if ((key in EDITABLE && (sameModel || key !in OF_THE_DEVICE)) || key == "password") settings.put(key, saved.get(key))
        settings.put("controls", controls.complete(settings.optJSONObject("controls")))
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
        .put("bosses", 0)
        .put("xpRate", 1)
        .put("heapMb", if (Device.memoryMb(context) >= 7_000) 2048 else 1536) // the world alone needs some 770, and each bot 5 or 6 more
        .put("graphics", "auto")
        .put("webgpu", false)
        .put("secondScreen", true)

    /** Settings of versions up to 0.1.32, which had one kind of bot and gave the world as much memory as that needed. */
    private fun carryOver(saved: JSONObject) {
        saved.put("townsfolk", saved.remove("population") ?: return)
        if (saved.optInt("heapMb") == 1536) saved.remove("heapMb")
    }

    companion object {
        private val EDITABLE = setOf("character", "ownerPowers", "tutorial", "townsfolk", "hunters", "pkers", "bosses", "xpRate", "heapMb", "graphics", "webgpu", "secondScreen", "controls")
        private val OF_THE_DEVICE = setOf("heapMb", "graphics", "webgpu", "secondScreen")
        private val NAME = Regex("[A-Za-z0-9][A-Za-z0-9 _-]{0,11}")
        private const val LETTERS = "abcdefghjkmnpqrstuvwxyz23456789"

        /** A random word nobody has to type: the character's password, or the key of the world panel. */
        fun secret(length: Int): String {
            val random = SecureRandom()
            return String(CharArray(length) { LETTERS[random.nextInt(LETTERS.length)] })
        }
    }
}
