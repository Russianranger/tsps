package io.github.russianranger.tsps

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import org.json.JSONObject

/** What the bot trial needs to know about the device it runs on. */
object Device {
    fun about(context: Context): JSONObject = JSONObject()
        .put("model", "${Build.MANUFACTURER} ${Build.MODEL}")
        .put("android", Build.VERSION.RELEASE)
        .put("chip", if (Build.VERSION.SDK_INT >= 31) Build.SOC_MODEL else Build.HARDWARE)
        .put("memoryMb", memoryMb(context))
        .put("cores", Runtime.getRuntime().availableProcessors())
        .put("secondScreen", SecondScreen.exists(context))
        .put("screens", SecondScreen.list(context))

    fun memoryMb(context: Context) = memory(context).totalMem / Engine.MB

    fun sample(context: Context): JSONObject {
        val memory = memory(context)
        val battery = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        return JSONObject()
            .put("freeMb", memory.availMem / Engine.MB)
            .put("lowMemory", memory.lowMemory)
            .put("thermal", context.getSystemService(PowerManager::class.java).currentThermalStatus)
            .put("batteryPercent", battery?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1)
            .put("batteryCelsius", (battery?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) ?: 0) / 10.0)
            .put("charging", (battery?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0) != 0)
    }

    private fun memory(context: Context) = ActivityManager.MemoryInfo().also {
        context.getSystemService(ActivityManager::class.java).getMemoryInfo(it)
    }
}
