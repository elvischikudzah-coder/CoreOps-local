// Vantora phone app (new). Signed out: sign in. Signed in: receipts.
//
// lib/core comes from the previous app: the connection to the Vantora server and the sign-in
// session (api.dart), offline sending and the read cache (offline_store.dart), and device storage
// housekeeping (storage.dart).
import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/core/device/device_link.dart';
import 'package:vantora/core/offline/offline_store.dart';
import 'package:vantora/core/offline/storage.dart';
import 'package:vantora/features/receipts/receipts_screen.dart';
import 'package:vantora/features/signin/signin_screen.dart';
import 'package:vantora/ui/theme.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // HTTPS on the office Wi-Fi uses Vantora's own certificate authority: trust it as well as the usual ones.
  try {
    final ca = await rootBundle.load('assets/vantora-ca.pem');
    SecurityContext.defaultContext.setTrustedCertificatesBytes(ca.buffer.asUint8List());
  } catch (_) {}
  unawaited(DeviceStorage.startup());
  await Session.i.load();
  // Changes saved offline (receipt photos, details, withdrawals) are sent by this.
  Outbox.i.sender = Api.sendQueued;
  runApp(const VantoraApp());
  // Company phone: links itself in the background when IT added it (no screen).
  DeviceLink.start();
}

class VantoraApp extends StatelessWidget {
  const VantoraApp({super.key});

  @override
  Widget build(BuildContext context) => MaterialApp(
        title: 'Vantora',
        debugShowCheckedModeBanner: false,
        theme: buildTheme(Brightness.light),
        darkTheme: buildTheme(Brightness.dark),
        // A sign-in link (vantora://app/signin?server=…&code=…) opens here and signs in by itself.
        onGenerateRoute: (s) {
          final uri = Uri.tryParse(s.name ?? '');
          if (uri == null || uri.path != '/signin') return null;
          return MaterialPageRoute(builder: (_) => LinkSignIn(server: uri.queryParameters['server'] ?? '', code: uri.queryParameters['code'] ?? ''));
        },
        onUnknownRoute: (_) => MaterialPageRoute(builder: (_) => const SizedBox.shrink()),
        home: ListenableBuilder(
          listenable: Session.i,
          builder: (context, _) => !Session.i.signedIn
              ? const SignInScreen()
              : Session.i.mustChangePassword
                  ? const NewPasswordScreen()
                  : const ReceiptsScreen(),
        ),
      );
}
