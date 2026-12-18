// Vantora desktop app (Windows and macOS).
//
// A native window around the full Vantora web app: the app is shown in the system's own browser
// engine (WebView2 on Windows, WebKit on macOS) and the desktop shell adds what a browser tab
// can't: its own window and menu, a remembered server address, native notifications, saving
// downloads to the Downloads folder, an offline screen that reconnects by itself, and keyboard
// shortcuts. Every Vantora page works as soon as the server has it — nothing is duplicated here.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:window_manager/window_manager.dart';

import 'package:vantora_desktop/core/data/settings.dart';
import 'package:vantora_desktop/core/data/trust.dart';
import 'package:vantora_desktop/core/ui/glass.dart';
import 'package:vantora_desktop/core/ui/theme.dart';
import 'package:vantora_desktop/features/connect/view/connect_screen.dart';
import 'package:vantora_desktop/features/notifications/data/notify.dart';
import 'package:vantora_desktop/features/server/bloc/server_cubit.dart';
import 'package:vantora_desktop/features/shell/view/shell.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await windowManager.ensureInitialized();
  await windowManager.waitUntilReadyToShow(
    const WindowOptions(size: Size(1440, 900), minimumSize: Size(1024, 680), center: true, title: 'Vantora', titleBarStyle: TitleBarStyle.normal),
    () async {
      await windowManager.show();
      await windowManager.focus();
    },
  );
  await VantoraTrust.setUp();
  await Settings.load();
  await DesktopNotifications.init();
  runApp(const VantoraDesktop());
}

class VantoraDesktop extends StatelessWidget {
  const VantoraDesktop({super.key});

  @override
  Widget build(BuildContext context) {
    return BlocProvider(
      create: (_) => ServerCubit(),
      child: MaterialApp(
        title: 'Vantora',
        debugShowCheckedModeBanner: false,
        theme: buildTheme(Brightness.light),
        darkTheme: buildTheme(Brightness.dark),
        themeMode: ThemeMode.system, // black and white: light or dark as Windows/macOS is
        builder: (context, child) => Backdrop(child: child ?? const SizedBox()),
        home: BlocBuilder<ServerCubit, String?>(builder: (context, server) {
          final cubit = context.read<ServerCubit>();
          return server == null
              ? ConnectScreen(onConnected: cubit.connect)
              : Shell(key: ValueKey(server), server: server, onChangeServer: cubit.change);
        }),
      ),
    );
  }
}

bool get isMac => Platform.isMacOS;
