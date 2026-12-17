// Vantora mobile. Feature-first layout (lib/features/<feature>/{bloc,data,view}) with Bloc:
// AuthCubit (getting in), ModulesCubit (tab bar), HomeCubit (home + notifications),
// ReceiptsCubit (scan / import, offline reading, OpenCV, upload, gallery).
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:workmanager/workmanager.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/core/notify/phone_alerts.dart';
import 'package:vantora/core/notify/service_call.dart';
import 'package:vantora/core/offline/offline_store.dart';
import 'package:vantora/core/offline/storage.dart';
import 'package:vantora/core/ui/glass.dart';
import 'package:vantora/core/ui/logo.dart';
import 'package:vantora/core/ui/theme.dart';
import 'package:vantora/features/appearance/bloc/appearance_cubit.dart';
import 'package:vantora/features/auth/bloc/auth_cubit.dart';
import 'package:vantora/features/auth/view/onboarding.dart';
import 'package:vantora/features/auth/view/signin.dart';
import 'package:vantora/features/home/bloc/home_cubit.dart';
import 'package:vantora/features/home/view/home_shell.dart';
import 'package:vantora/features/modules/bloc/modules_cubit.dart';
import 'package:vantora/features/receipts/bloc/receipts_cubit.dart';
import 'package:vantora/features/receipts/data/receipt_store.dart';
import 'package:vantora/features/sync/bloc/sync_cubit.dart';

@pragma('vm:entry-point')
void callbackDispatcher() {
  Workmanager().executeTask((task, _) async {
    WidgetsFlutterBinding.ensureInitialized();
    if (task == 'sync-receipts') {
      await PhoneAlerts.backgroundCheck();
      return backgroundSync();
    }
    return true;
  });
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // Small on the device: image memory capped, old temporary files and excess cache removed.
  unawaited(DeviceStorage.startup());
  unawaited(PhoneAlerts.init(askPermission: true));
  runApp(MultiBlocProvider(
    providers: [
      BlocProvider(create: (_) => AuthCubit(Session.i)..start(registerBackground: () => registerReceiptSync(callbackDispatcher))),
      BlocProvider(create: (_) => ModulesCubit(Session.i)..load()),
      BlocProvider(create: (_) => HomeCubit()),
      BlocProvider(create: (_) => ReceiptsCubit(Receipts.i)),
      BlocProvider(create: (_) => AppearanceCubit()..load()),
      BlocProvider(create: (_) => SyncCubit(Outbox.i)),
    ],
    child: const VantoraApp(),
  ));
}

class VantoraApp extends StatelessWidget {
  const VantoraApp({super.key});
  @override
  Widget build(BuildContext context) => BlocBuilder<AppearanceCubit, AppearanceState>(
      buildWhen: (a, b) => a.mode != b.mode,
      builder: (context, look) => MaterialApp(
        title: 'Vantora',
        debugShowCheckedModeBanner: false,
        theme: buildTheme(Brightness.light),
        darkTheme: buildTheme(Brightness.dark),
        themeMode: look.mode, // follows the phone unless set in Profile → Appearance
        // The soft grey-blue backdrop sits behind every screen.
        builder: (context, child) => ServiceCallLayer(
            onOpen: (link) => PhoneAlerts.tapped.value = link, child: Backdrop(child: child ?? const SizedBox())),
        home: const Root(),
      ));
}

/// Splash (spinning logo) → onboarding → sign in → new password → fingerprint/face → the app.
class Root extends StatefulWidget {
  const Root({super.key});
  @override
  State<Root> createState() => _RootState();
}

class _RootState extends State<Root> with WidgetsBindingObserver {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final auth = context.read<AuthCubit>();
    if (state == AppLifecycleState.paused) auth.paused();
    if (state == AppLifecycleState.resumed) auth.resumed();
  }

  @override
  Widget build(BuildContext context) {
    return BlocConsumer<AuthCubit, AuthState>(
      listener: (context, st) {
        // Permissions / modules may have changed: follow them.
        context.read<ModulesCubit>().load();
      },
      builder: (context, st) {
        final auth = context.read<AuthCubit>();
        final page = switch (st.stage) {
          AuthStage.starting => const Scaffold(backgroundColor: Colors.transparent, body: LoadingView(label: 'Vantora')),
          AuthStage.onboarding => Onboarding(onDone: auth.onboarded),
          AuthStage.signedOut => SignIn(onSignedIn: auth.signedIn),
          AuthStage.changePassword => const ChangePasswordScreen(),
          AuthStage.locked => LockScreen(onUnlocked: auth.unlocked),
          AuthStage.ready => const HomeShell(),
        };
        return AnimatedSwitcher(duration: const Duration(milliseconds: 300), child: KeyedSubtree(key: ValueKey(st.stage), child: page));
      },
    );
  }
}
