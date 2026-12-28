package io.github.russianranger.tsps

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class NamesTest {
    private val now = 1_800_000_000_000
    private val logins = listOf("Wayfarer", "Old Hero")

    @Test fun `a typed name loses the spaces it has too many`() {
        assertEquals("Sir Pixel", Names.clean("  Sir   Pixel "))
        for (bad in listOf("", "   ", "Sir!", "Sir-Pixel", "Sir_Pixel", "Thirteen char", "\u00c9milie")) assertThrows(bad, IllegalArgumentException::class.java) { Names.clean(bad) }
    }

    @Test fun `a new name keeps its character, and another takes its place`() {
        val file = JSONObject()
        assertNull(Names.of(file, "Wayfarer"))
        Names.give(file, "Wayfarer", "Sir Pixel", now)
        assertEquals("Sir Pixel", Names.of(file, "wayfarer"))
        Names.give(file, "wayfarer", "Bob", now + 1)
        assertEquals("Bob", Names.of(file, "Wayfarer"))
        // As the server writes it: by the character's key, with what he still holds.
        assertEquals("""{"accounts":{"wayfarer":{"changedAt":${now + 1},"held":[],"name":"Bob"}}}""", sorted(file))
    }

    @Test fun `names the server still holds for a character stay held`() {
        val file = JSONObject("""{"accounts":{"wayfarer":{"name":"B","changedAt":1,"held":[{"name":"A","until":${now + 5}},{"name":"Gone","until":${now - 5}},{"name":"C","until":${now + 5}}]}}}""")
        Names.give(file, "Wayfarer", "C", now)
        assertEquals("""{"accounts":{"wayfarer":{"changedAt":$now,"held":[{"name":"A","until":${now + 5}}],"name":"C"}}}""", sorted(file))
    }

    @Test fun `nobody gets the name of another character`() {
        val file = JSONObject("""{"accounts":{"old hero":{"name":"Bob","changedAt":1,"held":[{"name":"Rob","until":${now + 5}},{"name":"Tom","until":${now - 5}}]}}}""")
        for (taken in listOf("Old Hero", "old  hero", "BOB", "rob")) assertFalse(taken, Names.isFree(file, logins, "Wayfarer", taken, now))
        for (free in listOf("Tom", "Sir Pixel", "Wayfarer")) assertTrue(free, Names.isFree(file, logins, "Wayfarer", free, now))
        // His own are his: the one he was made with, the one he has and those he had.
        for (own in listOf("Old Hero", "Bob", "Rob")) assertTrue(own, Names.isFree(file, logins, "old hero", own, now))
        // Somebody new cannot have any that is or was somebody's.
        for (taken in listOf("wayfarer", "Old Hero", "Bob", "Rob")) assertFalse(taken, Names.isFree(file, logins, null, taken, now))
        assertTrue(Names.isFree(JSONObject(), emptyList(), null, "Wayfarer", now))
    }

    /** Its text with the keys in order, which JSON itself has none of. */
    private fun sorted(value: Any): String = when (value) {
        is JSONObject -> value.keys().asSequence().toList().sorted().joinToString(",", "{", "}") { "\"$it\":${sorted(value.get(it))}" }
        is JSONArray -> (0 until value.length()).joinToString(",", "[", "]") { sorted(value.get(it)) }
        is String -> "\"$value\""
        else -> value.toString()
    }
}
