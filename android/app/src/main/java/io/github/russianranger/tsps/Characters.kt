package io.github.russianranger.tsps

import android.database.sqlite.SQLiteDatabase
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException

/**
 * The characters of the world, from what the server keeps of them: a database with everybody's save, and a file with the
 * names they go by (docs/display-names.md). `login` is the name a character was made with. It stays what the server knows
 * him by; `name` is what he is called.
 */
class Characters(private val saves: File, private val scratch: File) {
    private val namesFile = File(saves, "display-names.json")

    /**
     * `{ login, name, level, playedAt }` of each, the one played last first. The bots are not among them: they are not saved.
     * Whoever has been given a name before he was first saved is, without the last two.
     */
    fun list(): List<JSONObject> {
        val names = runCatching(::names).getOrDefault(JSONObject())
        val saved = saved()
        val known = saved.map { Names.key(it.getString("login")) }
        val others = names.optJSONObject("accounts")?.keys()?.asSequence().orEmpty().filter { it !in known }.map { JSONObject().put("login", it) }
        return (saved + others).onEach {
            val login = it.getString("login")
            it.put("name", Names.of(names, login) ?: login)
        }.sortedByDescending { it.optString("playedAt") }
    }

    /** Reads a copy. Android changes how a database it opens keeps its journal, and deletes one that it takes for damaged. */
    private fun saved(): List<JSONObject> {
        if (!File(saves, DATABASE).exists()) return emptyList()
        deleteTree(scratch)
        scratch.mkdirs()
        for (part in listOf(DATABASE, "$DATABASE-wal")) File(saves, part).takeIf { it.exists() }?.copyTo(File(scratch, part))
        return SQLiteDatabase.openDatabase(File(scratch, DATABASE).path, null, SQLiteDatabase.OPEN_READWRITE or SQLiteDatabase.NO_LOCALIZED_COLLATORS).use { database ->
            // Characters of a league and the like have keys such as "league:bob".
            val keys = database.rawQuery("SELECT username, updated_at FROM player_saves WHERE username NOT LIKE '%:%'", null).use { rows ->
                List(rows.count) { rows.moveToNext(); rows.getString(0) to rows.getString(1) }
            }
            keys.map { (key, playedAt) ->
                // One at a time, for one that is too much for Android not to hide the others.
                val save = runCatching {
                    database.rawQuery("SELECT save_json FROM player_saves WHERE username = ?", arrayOf(key)).use { row -> row.moveToFirst(); JSONObject(row.getString(0)) }
                }.onFailure { Log.w("tsps", "The save of $key cannot be read here", it) }.getOrNull()
                val levels = save?.optJSONObject("skills")?.optJSONArray("maxLevel")
                JSONObject()
                    .put("login", save?.optString("displayName")?.takeIf { Names.key(it) == key } ?: key)
                    .put("playedAt", playedAt)
                    .apply { if (levels != null) put("level", (0 until levels.length()).sumOf { levels.optInt(it) }) }
            }
        }
    }

    private fun names(): JSONObject = try {
        JSONObject(namesFile.readText())
    } catch (_: FileNotFoundException) {
        JSONObject()
    }

    /** Whether a new character can have this name: nobody else may be called so, or have been made with it. */
    fun isFree(name: String): Boolean = Names.isFree(names(), list().map { it.getString("login") }, null, name, System.currentTimeMillis())

    /** Renames a character of a world that is stopped. A running one does it itself (`rename` in runtime/host.cjs). */
    fun rename(login: String, name: String) {
        val now = System.currentTimeMillis()
        val names = names()
        if (!Names.isFree(names, list().map { it.getString("login") }, login, name, now)) throw IOException("Another character has that name")
        Names.give(names, login, name, now)
        writeWhole(namesFile) { it.writeText(names.toString(2)) }
    }

    companion object {
        const val DATABASE = "players.sqlite"
    }
}

/** Names, and the server's file of them, by the server's rules (game/entity/impl/player/DisplayNames.ts): `{ accounts: { <key>: { name, changedAt, held: [{ name, until }] } } }`. */
object Names {
    private val GOOD = Regex("[A-Za-z0-9]+( [A-Za-z0-9]+)*")

    /** The name somebody typed, without spaces too many. Throws when the server would not have it. */
    fun clean(typed: String): String {
        val name = typed.trim().replace(Regex(" +"), " ")
        if (name.length > 12 || !GOOD.matches(name)) throw IllegalArgumentException("A name is 1 to 12 letters, digits or spaces")
        return name
    }

    /** What two ways to write a name have in common when they are the same name. */
    fun key(name: String) = name.replace('_', ' ').trim().replace(Regex(" +"), " ").lowercase()

    /** What a character is called, or null when nobody has given him a name of his own. */
    fun of(file: JSONObject, login: String): String? = file.optJSONObject("accounts")?.optJSONObject(key(login))?.optString("name")?.takeIf { it.isNotEmpty() }

    /** Whether `login`, or a new character when it is null, can take the name, in a world with characters made with the names in `logins`. */
    fun isFree(file: JSONObject, logins: List<String>, login: String?, name: String, now: Long): Boolean {
        val own = login?.let(::key)
        val wanted = key(name)
        if (logins.any { key(it) == wanted && key(it) != own }) return false
        val accounts = file.optJSONObject("accounts") ?: return true
        return accounts.keys().asSequence().filter { it != own }.none { account ->
            val entry = accounts.getJSONObject(account)
            key(entry.optString("name")) == wanted || entry.optJSONArray("held").objects().any { key(it.optString("name")) == wanted && it.optLong("until") > now }
        }
    }

    /** Whoever changes his name here does not keep the old one from others: there are none. */
    fun give(file: JSONObject, login: String, name: String, now: Long) {
        val accounts = file.optJSONObject("accounts") ?: JSONObject().also { file.put("accounts", it) }
        val held = accounts.optJSONObject(key(login))?.optJSONArray("held").objects().filter { it.optLong("until") > now && key(it.optString("name")) != key(name) }
        accounts.put(key(login), JSONObject().put("name", name).put("changedAt", now).put("held", JSONArray(held)))
    }

    private fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else List(length()) { getJSONObject(it) }
}
