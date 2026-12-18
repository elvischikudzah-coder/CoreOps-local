package co.vantora.app

import android.Manifest
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import co.vantora.app.mdm.AdminReceiver
import co.vantora.app.mdm.Bridge
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

/** Flutter UI. Company phone management (co.vantora.app.mdm) has no screen of its own: IT adds the
 *  phone on the portal, the app links it in the background, and Android's own prompts ask the
 *  person once for location (lost phones) and screen lock. */
class MainActivity : FlutterFragmentActivity() {
    private val prefs by lazy { getSharedPreferences("vantora_ask", Context.MODE_PRIVATE) }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "vantora/mdm").setMethodCallHandler { call, result ->
            if (call.method == "askOnce") { askNext(); result.success(null); return@setMethodCallHandler }
            Bridge.handle(applicationContext, call.method, call.arguments, object : Bridge.Reply {
                override fun ok(value: Any?) = runOnUiThread { result.success(value) }
                override fun error(message: String) = runOnUiThread { result.error("mdm", message, null) }
            })
        }
    }

    private fun granted(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    /** Each Android prompt is shown at most once; the next one follows when the person answers. */
    private fun askNext() {
        when {
            !granted(Manifest.permission.ACCESS_FINE_LOCATION) && !prefs.getBoolean("location", false) -> {
                prefs.edit().putBoolean("location", true).apply()
                requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), 41)
            }
            granted(Manifest.permission.ACCESS_FINE_LOCATION) && !granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION) && !prefs.getBoolean("background", false) -> {
                prefs.edit().putBoolean("background", true).apply()
                requestPermissions(arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION), 42)
            }
            !prefs.getBoolean("admin", false) -> {
                prefs.edit().putBoolean("admin", true).apply()
                val dpm = getSystemService(DevicePolicyManager::class.java)
                val admin = ComponentName(this, AdminReceiver::class.java)
                if (!dpm.isDeviceOwnerApp(packageName) && !dpm.isAdminActive(admin)) {
                    startActivity(Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN)
                        .putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, admin)
                        .putExtra(DevicePolicyManager.EXTRA_ADD_EXPLANATION, "Your company IT added this phone to Vantora. This lets IT lock the screen if the phone is lost. Vantora never erases a personal phone."))
                }
            }
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 41 || requestCode == 42) askNext()
    }
}
