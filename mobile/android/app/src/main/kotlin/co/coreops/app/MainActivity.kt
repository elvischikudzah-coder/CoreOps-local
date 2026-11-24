package co.coreops.app

import co.coreops.app.mdm.Bridge
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

/** Flutter UI. Device management (Device Owner, lost mode) lives in co.coreops.app.mdm. */
class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "coreops/mdm").setMethodCallHandler { call, result ->
            Bridge.handle(applicationContext, call.method, call.arguments, object : Bridge.Reply {
                override fun ok(value: Any?) = runOnUiThread { result.success(value) }
                override fun error(message: String) = runOnUiThread { result.error("mdm", message, null) }
            })
        }
    }
}
