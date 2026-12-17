// Vantora phone app: starting again from a blank screen.
//
// Kept from the previous app (lib/core): the connection to the Vantora server and the sign-in
// session (api.dart), offline sending and the read cache (offline_store.dart), and device storage
// housekeeping (storage.dart). Everything else is to be rebuilt.
import 'dart:async';

import 'package:flutter/material.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/core/offline/storage.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  unawaited(DeviceStorage.startup());
  await Session.i.load();
  runApp(const VantoraApp());
}

class VantoraApp extends StatelessWidget {
  const VantoraApp({super.key});

  @override
  Widget build(BuildContext context) => MaterialApp(
        title: 'Vantora',
        debugShowCheckedModeBanner: false,
        theme: ThemeData(colorSchemeSeed: const Color(0xFF1E3A8A), useMaterial3: true),
        darkTheme: ThemeData(colorSchemeSeed: const Color(0xFF1E3A8A), brightness: Brightness.dark, useMaterial3: true),
        home: const Scaffold(body: Center(child: Text('Vantora'))),
      );
}
