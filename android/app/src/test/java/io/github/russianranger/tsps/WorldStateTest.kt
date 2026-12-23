package io.github.russianranger.tsps

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WorldStateTest {
    private val world = WorldState()
    private fun event(json: String) = world.onEvent(JSONObject(json)) { JSONObject().put("freeMb", 3000) }

    private fun boot() {
        world.starting(1)
        event("""{"type":"phase","phase":"downloading"}""")
        event("""{"type":"progress","phase":"downloading","done":5,"total":10}""")
        assertEquals(5, world.json.getInt("done"))
        event("""{"type":"phase","phase":"loading"}""")
        assertFalse(world.json.has("done"))
        event("""{"type":"ready","at":9,"bootMs":100}""")
    }

    @Test fun `follows a world from start to a clean stop`() {
        boot()
        assertEquals("running", world.state)
        assertFalse(world.json.has("phase"))
        event("""{"type":"metrics","bots":25}""")
        assertEquals(3000, world.json.getJSONObject("device").getInt("freeMb"))
        event("""{"type":"stopping"}""")
        assertTrue(world.alive)
        world.onExit(0)
        assertEquals("stopped", world.state)
        assertFalse(world.json.has("metrics"))
    }

    @Test fun `a reason given by the world is kept over its exit code`() {
        world.starting(1)
        event("""{"type":"fatal","where":"start","message":"port 43594 is in use"}""")
        world.onExit(1)
        assertEquals("failed", world.state)
        assertEquals("port 43594 is in use", world.json.getString("message"))
        world.starting(2)
        assertFalse(world.json.has("message"))
    }

    @Test fun `a world stopped from its own panel has stopped, not failed`() {
        boot()
        world.onExit(0)
        assertEquals("stopped", world.state)
    }

    @Test fun `an exit nobody asked for is a failure`() {
        boot()
        world.onExit(3)
        assertEquals("failed", world.state)
        assertTrue(world.json.getString("message").contains("code 3"))
    }

    @Test fun `running out of memory says what to do about it`() {
        boot()
        world.onLine("FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory")
        world.onExit(134)
        assertTrue(world.json.getString("message").contains("fewer townsfolk"))
        boot()
        world.onExit(137)
        assertTrue(world.json.getString("message").startsWith("Android ended the world"))
    }

    @Test fun `a trial keeps its rows, with the device at the time, after the world has stopped`() {
        boot()
        event("""{"type":"trial","state":"step","steps":[0,25],"index":0,"target":0,"phase":"measuring","progress":0.5}""")
        event("""{"type":"trial","state":"row","index":0,"row":{"target":0}}""")
        event("""{"type":"trial","state":"step","steps":[0,25],"index":1,"target":25,"phase":"settling","progress":0}""")
        assertEquals("running", world.json.getJSONObject("trial").getString("state"))
        event("""{"type":"trial","state":"done"}""")
        event("""{"type":"stopping"}""")
        world.onExit(0)
        world.starting(3)
        val trial = world.json.getJSONObject("trial")
        assertEquals("done", trial.getString("state"))
        assertEquals(3000, trial.getJSONArray("rows").getJSONObject(0).getJSONObject("device").getInt("freeMb"))
        event("""{"type":"trial","state":"step","steps":[0],"index":0,"target":0,"phase":"arriving","progress":0}""")
        assertEquals("a new trial starts empty", 0, world.json.getJSONObject("trial").getJSONArray("rows").length())
    }
}
