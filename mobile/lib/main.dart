import 'package:flutter/material.dart';
import 'package:workmanager/workmanager.dart';

import 'api.dart';
import 'logo.dart';
import 'receipts.dart';
import 'screens/home.dart';
import 'screens/onboarding.dart';
import 'screens/signin.dart';
import 'theme.dart';

@pragma('vm:entry-point')
void callbackDispatcher() {
  Workmanager().executeTask((task, _) async {
    WidgetsFlutterBinding.ensureInitialized();
    if (task == 'sync-receipts') return backgroundSync();
    return true;
  });
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const CoreOpsApp());
}

class CoreOpsApp extends StatelessWidget {
  const CoreOpsApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
        title: 'CoreOps',
        debugShowCheckedModeBanner: false,
        theme: buildTheme(Brightness.light),
        darkTheme: buildTheme(Brightness.dark),
        themeMode: ThemeMode.dark, // dark is CoreOps' main look, as on the web
        home: const Root(),
      );
}

/// Splash (logo) → onboarding (first run) → sign in → the app.
class Root extends StatefulWidget {
  const Root({super.key});
  @override
  State<Root> createState() => _RootState();
}

class _RootState extends State<Root> {
  bool ready = false;

  @override
  void initState() {
    super.initState();
    _start();
  }

  Future<void> _start() async {
    final started = DateTime.now();
    await Session.i.load();
    try {
      await Workmanager().initialize(callbackDispatcher);
      await Workmanager().registerPeriodicTask('sync-receipts', 'sync-receipts', frequency: const Duration(minutes: 15),
          constraints: Constraints(networkType: NetworkType.connected), existingWorkPolicy: ExistingPeriodicWorkPolicy.keep);
    } catch (_) {}
    if (Session.i.signedIn) {
      try { await Session.i.refreshMe(); } catch (_) {} // offline: keep the saved profile
      await Receipts.i.load();
    }
    // Let the logo be seen for a moment.
    final wait = const Duration(milliseconds: 1200) - DateTime.now().difference(started);
    if (wait > Duration.zero) await Future.delayed(wait);
    if (mounted) setState(() => ready = true);
    Session.i.addListener(() { if (mounted) setState(() {}); });
  }

  @override
  Widget build(BuildContext context) {
    if (!ready) return Scaffold(backgroundColor: C.of(context).frame, body: const Center(child: LogoLoader(label: 'CoreOps')));
    if (!Session.i.onboarded) return Onboarding(onDone: () => Session.i.setOnboarded());
    if (!Session.i.signedIn) return SignIn(onSignedIn: () async { await Receipts.i.load(); if (mounted) setState(() {}); });
    return const HomeShell();
  }
}
