// First run (or "Change server"): where is Vantora? The address is checked before it is saved.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'package:vantora_desktop/core/ui/glass.dart';
import 'package:vantora_desktop/core/ui/logo.dart';
import 'package:vantora_desktop/core/ui/theme.dart';
import 'package:vantora_desktop/features/connect/bloc/connect_cubit.dart';

class ConnectScreen extends StatelessWidget {
  final Future<void> Function(String server) onConnected;
  const ConnectScreen({super.key, required this.onConnected});
  @override
  Widget build(BuildContext context) => BlocProvider(create: (_) => ConnectCubit(onConnected), child: const _ConnectView());
}

class _ConnectView extends StatefulWidget {
  const _ConnectView();
  @override
  State<_ConnectView> createState() => _ConnectViewState();
}

class _ConnectViewState extends State<_ConnectView> {
  final ctl = TextEditingController(text: 'https://localhost:8080');

  @override
  void dispose() {
    ctl.dispose();
    super.dispose();
  }

  void _connect() => context.read<ConnectCubit>().connect(ctl.text);

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final st = context.watch<ConnectCubit>().state;
    final busy = st.busy, error = st.error;
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 440),
          child: Glass(
            radius: 28,
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                const Center(child: VantoraMark(size: 56)),
                const SizedBox(height: 20),
                Text('Connect to Vantora', textAlign: TextAlign.center, style: TextStyle(fontSize: 30, fontWeight: FontWeight.w300, color: c.inkStrong, letterSpacing: -.4)),
                const SizedBox(height: 6),
                Text('Enter your company’s Vantora address. You sign in on the next screen.', textAlign: TextAlign.center, style: TextStyle(color: c.ink2)),
                const SizedBox(height: 24),
                Text('Server address', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w500, color: c.inkStrong)),
                const SizedBox(height: 6),
                TextField(
                  controller: ctl,
                  autofocus: true,
                  enabled: !busy,
                  onSubmitted: (_) => _connect(),
                  decoration: const InputDecoration(hintText: 'e.g. vantora.yourcompany.co.zw'),
                ),
                if (error != null) ...[
                  const SizedBox(height: 10),
                  Text(error, style: TextStyle(color: c.error, fontSize: 13)),
                ],
                const SizedBox(height: 20),
                FilledButton(onPressed: busy ? null : _connect, child: Text(busy ? 'Checking…' : 'Connect')),
                const SizedBox(height: 12),
                Text('On the computer that runs Vantora, use https://localhost:8080.', textAlign: TextAlign.center, style: TextStyle(fontSize: 12, color: c.ink3)),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}
