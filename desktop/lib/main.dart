// CoreOps desktop app (Windows and macOS).
//
// A native window around the full CoreOps web app: the app is shown in the system's own browser
// engine (WebView2 on Windows, WebKit on macOS) and the desktop shell adds what a browser tab
// can't: its own window and menu, a remembered server address, native notifications, saving
// downloads to the Downloads folder, an offline screen that reconnects by itself, and keyboard
// shortcuts. Every CoreOps page works as soon as the server has it — nothing is duplicated here.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:window_manager/window_manager.dart';

import 'connect.dart';
import 'glass.dart';
import 'notify.dart';
import 'settings.dart';
import 'shell.dart';
import 'theme.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await windowManager.ensureInitialized();
  await windowManager.waitUntilReadyToShow(
    const WindowOptions(size: Size(1440, 900), minimumSize: Size(1024, 680), center: true, title: 'CoreOps', titleBarStyle: TitleBarStyle.normal),
    () async {
      await windowManager.show();
      await windowManager.focus();
    },
  );
  await Settings.load();
  await DesktopNotifications.init();
  runApp(const CoreOpsDesktop());
}

class CoreOpsDesktop extends StatefulWidget {
  const CoreOpsDesktop({super.key});
  @override
  State<CoreOpsDesktop> createState() => _CoreOpsDesktopState();
}

class _CoreOpsDesktopState extends State<CoreOpsDesktop> {
  String? server = Settings.server;

  void _setServer(String? s) => setState(() => server = s);

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'CoreOps',
      debugShowCheckedModeBanner: false,
      theme: buildTheme(Brightness.light),
      themeMode: ThemeMode.light, // the glass design (same as the mobile app and the web)
      builder: (context, child) => Backdrop(child: child ?? const SizedBox()),
      home: server == null
          ? ConnectScreen(onConnected: (s) async { await Settings.setServer(s); _setServer(s); })
          : Shell(
              key: ValueKey(server),
              server: server!,
              onChangeServer: () async { await Settings.setServer(null); _setServer(null); },
            ),
    );
  }
}

bool get isMac => Platform.isMacOS;
