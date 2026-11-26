// First run (or "Change server"): where is CoreOps? The address is checked before it is saved.
import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;

import 'glass.dart';
import 'logo.dart';
import 'settings.dart';
import 'theme.dart';

class ConnectScreen extends StatefulWidget {
  final Future<void> Function(String server) onConnected;
  const ConnectScreen({super.key, required this.onConnected});
  @override
  State<ConnectScreen> createState() => _ConnectScreenState();
}

class _ConnectScreenState extends State<ConnectScreen> {
  final ctl = TextEditingController(text: 'http://localhost:8080');
  bool busy = false;
  String? error;

  Future<void> _connect() async {
    final s = normalizeServer(ctl.text);
    if (s.isEmpty) { setState(() => error = 'Enter the CoreOps address.'); return; }
    setState(() { busy = true; error = null; });
    try {
      // A CoreOps server answers this without signing in.
      final r = await http.get(Uri.parse('$s/map/local.json')).timeout(const Duration(seconds: 8));
      final ok = r.statusCode == 200 && (jsonDecode(r.body) as Map).containsKey('available');
      if (!ok) throw const FormatException();
      await widget.onConnected(s);
    } on TimeoutException {
      setState(() => error = 'No answer from $s. Check the address and that CoreOps is running.');
    } catch (_) {
      setState(() => error = 'That address isn’t a CoreOps server, or it can’t be reached from this computer.');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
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
                const Center(child: CoreOpsMark(size: 56)),
                const SizedBox(height: 20),
                Text('Connect to CoreOps', textAlign: TextAlign.center, style: TextStyle(fontSize: 30, fontWeight: FontWeight.w300, color: c.inkStrong, letterSpacing: -.4)),
                const SizedBox(height: 6),
                Text('Enter your company’s CoreOps address. You sign in on the next screen.', textAlign: TextAlign.center, style: TextStyle(color: c.ink2)),
                const SizedBox(height: 24),
                Text('Server address', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w500, color: c.inkStrong)),
                const SizedBox(height: 6),
                TextField(
                  controller: ctl,
                  autofocus: true,
                  enabled: !busy,
                  onSubmitted: (_) => _connect(),
                  decoration: const InputDecoration(hintText: 'e.g. coreops.yourcompany.co.zw'),
                ),
                if (error != null) ...[
                  const SizedBox(height: 10),
                  Text(error!, style: TextStyle(color: c.error, fontSize: 13)),
                ],
                const SizedBox(height: 20),
                FilledButton(onPressed: busy ? null : _connect, child: Text(busy ? 'Checking…' : 'Connect')),
                const SizedBox(height: 12),
                Text('On the computer that runs CoreOps, use http://localhost:8080.', textAlign: TextAlign.center, style: TextStyle(fontSize: 12, color: c.ink3)),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}
