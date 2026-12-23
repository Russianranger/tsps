package io.github.russianranger.tsps

import android.view.KeyEvent
import android.view.MotionEvent
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ControlsTest {
    private val catalog = JSONObject(File("src/main/assets/controls.json").readText())
    private val controls = Controls(catalog)
    private val asked = ArrayList<String>()
    private fun bindings(chosen: JSONObject?) = controls.bindings(controls.complete(chosen)) { entry ->
        listOf("app", "game").firstOrNull(entry::has)?.let { kind -> { asked.add(entry.getString(kind)) } }
    }

    @Test fun `the triggers click, the left one with the right button`() {
        val bindings = bindings(null)
        assertEquals(Action.Click(MotionEvent.BUTTON_PRIMARY), bindings[PadButton.R2])
        assertEquals(Action.Click(MotionEvent.BUTTON_SECONDARY), bindings[PadButton.L2])
        assertEquals("every button does something to begin with", PadButton.entries.toSet(), bindings.keys)
        assertEquals("and no two the same", bindings.size, catalog.getJSONObject("defaults").let { all -> all.keys().asSequence().map(all::getString).toSet().size })
    }

    @Test fun `everything on the list does what it says`() {
        val groups = catalog.getJSONObject("groups")
        for (group in groups.keys()) for (id in groups.getJSONObject(group).keys()) {
            val action = bindings(JSONObject().put("buttons", JSONObject().put("a", id)))[PadButton.A]
            if (id == "nothing") assertEquals(null, action) else assertNotNull(id, action)
        }
        assertEquals(Action.Type(Key(KeyEvent.KEYCODE_SPACE, 57), repeats = true), bindings(null)[PadButton.A])
        for (button in listOf(PadButton.SELECT, PadButton.Y, PadButton.START)) (bindings(null)[button] as Action.Do).run()
        assertEquals(listOf("launcher", "panel(3)", "worldMap()"), asked)
    }

    @Test fun `a player's changes are kept, and what is unknown falls back`() {
        val chosen = JSONObject("""{"buttons":{"y":"music","x":"gone in this version"},"cursorSpeed":1.5,"invertCamera":true}""")
        val complete = controls.complete(chosen)
        val buttons = complete.getJSONObject("buttons")
        assertEquals("music", buttons.getString("y"))
        assertEquals("shift", buttons.getString("x"))
        assertEquals("left-click", buttons.getString("r2"))
        assertEquals(1.5, complete.getDouble("cursorSpeed"), 0.0)
        assertEquals(1.0, complete.getDouble("cameraSpeed"), 0.0)
        assertTrue(complete.getBoolean("invertCamera"))
        assertEquals("completing twice changes nothing", complete.toString(), controls.complete(complete).toString())
    }
}
