import 'package:flutter/material.dart';
import 'package:workmanager/workmanager.dart';

import 'api.dart';
import 'glass.dart';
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
        themeMode: ThemeMode.light, // the glass design is light
        // The soft grey-blue backdrop sits behind every screen.
        builder: (context, child) => Backdrop(child: child ?? const SizedBox()),
        home: const Root(),
      );
}

/// Splash (logo) → onboarding (first run) → sign in → new password (if asked) → fingerprint/face → the app.
class Root extends StatefulWidget {
  const Root({super.key});
  @override
  State<Root> createState() => _RootState();
}

class _RootState extends State<Root> with WidgetsBindingObserver {
  bool ready = false;
  bool locked = false;

  DateTime? _away;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _start();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  // Back after 5 minutes or more in the background: lock again, like a banking app.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) async {
    if (state == AppLifecycleState.paused) _away = DateTime.now();
    if (state == AppLifecycleState.resumed && _away != null && DateTime.now().difference(_away!) > const Duration(minutes: 5)) {
      _away = null;
      if (Session.i.signedIn && Session.i.biometric && await canUseBiometrics() && mounted) setState(() => locked = true);
    }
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
      // Reopening the app: unlock with fingerprint / face (if the phone has it and it's on).
      locked = Session.i.biometric && await canUseBiometrics();
    }
    // Let the logo be seen for a moment.
    final wait = const Duration(milliseconds: 1200) - DateTime.now().difference(started);
    if (wait > Duration.zero) await Future.delayed(wait);
    if (mounted) setState(() => ready = true);
    Session.i.addListener(() { if (mounted) setState(() {}); });
  }

  @override
  Widget build(BuildContext context) {
    if (!ready) return const Scaffold(backgroundColor: Colors.transparent, body: Center(child: LogoLoader(label: 'CoreOps')));
    if (!Session.i.onboarded) return Onboarding(onDone: () => Session.i.setOnboarded());
    if (!Session.i.signedIn) return SignIn(onSignedIn: () async { locked = false; await Receipts.i.load(); if (mounted) setState(() {}); });
    if (Session.i.mustChangePassword) return const ChangePasswordScreen();
    if (locked) return LockScreen(onUnlocked: () => setState(() => locked = false));
    return const HomeShell();
  }
}
