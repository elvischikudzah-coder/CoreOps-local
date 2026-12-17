package co.vantora.app

import android.content.Intent
import android.os.Build
import android.os.Bundle
import co.vantora.app.mdm.Bridge
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

/** Flutter UI. Device management (Device Owner, lost mode) lives in co.vantora.app.mdm. */
class MainActivity : FlutterFragmentActivity() { // FragmentActivity: needed for fingerprint / face unlock (local_auth)
    override fun onCreate(savedInstanceState: Bundle?) {
        overLockScreen(isServiceCall(intent))
        super.onCreate(savedInstanceState)
    }

    override fun onNewIntent(intent: Intent) {
        if (isServiceCall(intent)) overLockScreen(true)
        super.onNewIntent(intent)
    }

    /** Opened by the service call's notification (its payload is written by service_call.dart). */
    private fun isServiceCall(i: Intent?) = i?.getStringExtra("payload")?.startsWith("call:") == true

    /** Only during a call may the app show over the phone's lock screen. */
    private fun overLockScreen(on: Boolean) {
        if (Build.VERSION.SDK_INT < 27) return
        setShowWhenLocked(on)
        setTurnScreenOn(on)
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "vantora/call").setMethodCallHandler { call, result ->
            if (call.method == "ended") { overLockScreen(false); result.success(null) } else result.notImplemented()
        }
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "vantora/mdm").setMethodCallHandler { call, result ->
            Bridge.handle(applicationContext, call.method, call.arguments, object : Bridge.Reply {
                override fun ok(value: Any?) = runOnUiThread { result.success(value) }
                override fun error(message: String) = runOnUiThread { result.error("mdm", message, null) }
            })
        }
    }
}
