package co.vantora.app

import co.vantora.app.mdm.Bridge
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

/** Flutter UI. Device management (Device Owner, lost mode) lives in co.vantora.app.mdm.
 *  The app never shows over the lock screen (that was only for the old service calls). */
class MainActivity : FlutterFragmentActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "vantora/mdm").setMethodCallHandler { call, result ->
            Bridge.handle(applicationContext, call.method, call.arguments, object : Bridge.Reply {
                override fun ok(value: Any?) = runOnUiThread { result.success(value) }
                override fun error(message: String) = runOnUiThread { result.error("mdm", message, null) }
            })
        }
    }
}
