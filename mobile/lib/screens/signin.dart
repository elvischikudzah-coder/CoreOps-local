// Sign in with a one-time code: scan the QR on the web portal (Settings → Security → CoreOps
// mobile app), or type the code your Company Admin gave you.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../api.dart';
import '../logo.dart';
import '../theme.dart';

class SignIn extends StatefulWidget {
  final VoidCallback onSignedIn;
  const SignIn({super.key, required this.onSignedIn});
  @override
  State<SignIn> createState() => _SignInState();
}

class _SignInState extends State<SignIn> {
  final server = TextEditingController(text: Session.i.server ?? 'http://localhost:8080');
  final code = TextEditingController();
  bool busy = false;
  String? error;

  Future<void> _go(String s, String c) async {
    setState(() { busy = true; error = null; });
    try {
      await Session.i.signIn(s, c);
      widget.onSignedIn();
    } on ApiError catch (e) {
      setState(() => error = e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _scan() async {
    final raw = await Navigator.push<String>(context, MaterialPageRoute(builder: (_) => const _QrScan()));
    if (raw == null) return;
    try {
      final j = jsonDecode(raw) as Map<String, dynamic>;
      if (j['coreops'] != 'signin') throw const FormatException();
      server.text = j['server'] as String;
      code.text = j['code'] as String;
      await _go(server.text, code.text);
    } catch (_) {
      setState(() => error = "That isn't a CoreOps sign-in code. On the web, open Settings → Security → CoreOps mobile app.");
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Scaffold(
      backgroundColor: c.frame,
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(24, 48, 24, 24), children: [
          const Center(child: CoreOpsMark(size: 72)),
          const SizedBox(height: 20),
          Text('Sign in to CoreOps', textAlign: TextAlign.center, style: TextStyle(fontSize: 26, fontWeight: FontWeight.w700, color: c.inkStrong)),
          const SizedBox(height: 8),
          Text('Use a one-time code: scan the QR code from CoreOps on the web, or type the code your Company Admin gave you.',
              textAlign: TextAlign.center, style: TextStyle(fontSize: 14, height: 1.45, color: c.ink2)),
          const SizedBox(height: 28),
          FilledButton.icon(onPressed: busy ? null : _scan, icon: const Icon(Icons.qr_code_scanner), label: const Text('Scan QR code')),
          const SizedBox(height: 24),
          Row(children: [Expanded(child: Divider(color: c.line)), Padding(padding: const EdgeInsets.symmetric(horizontal: 12), child: Text('or enter a code', style: TextStyle(color: c.ink3, fontSize: 12))), Expanded(child: Divider(color: c.line))]),
          const SizedBox(height: 16),
          TextField(controller: code, textCapitalization: TextCapitalization.characters, autocorrect: false,
              style: const TextStyle(fontSize: 20, letterSpacing: 4, fontFamily: 'monospace'), textAlign: TextAlign.center,
              decoration: const InputDecoration(hintText: 'XXXXX-XXXXX')),
          const SizedBox(height: 12),
          TextField(controller: server, keyboardType: TextInputType.url, autocorrect: false, decoration: const InputDecoration(labelText: 'Server address', prefixIcon: Icon(Icons.dns_outlined))),
          if (error != null) ...[
            const SizedBox(height: 14),
            Container(padding: const EdgeInsets.all(12), decoration: BoxDecoration(color: c.error.withValues(alpha: .12), borderRadius: BorderRadius.circular(12)),
                child: Text(error!, style: TextStyle(color: c.error, fontSize: 13))),
          ],
          const SizedBox(height: 16),
          OutlinedButton(onPressed: busy ? null : () => _go(server.text, code.text), child: busy ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)) : const Text('Sign in')),
          const SizedBox(height: 24),
          Text('No code? On the web: Settings → Security → CoreOps mobile app. Or ask your Company Admin.', textAlign: TextAlign.center, style: TextStyle(color: c.ink3, fontSize: 12)),
        ]),
      ),
    );
  }
}

class _QrScan extends StatefulWidget {
  const _QrScan();
  @override
  State<_QrScan> createState() => _QrScanState();
}

class _QrScanState extends State<_QrScan> {
  bool done = false;
  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: Colors.black,
        appBar: AppBar(backgroundColor: Colors.black, foregroundColor: Colors.white, title: const Text('Scan sign-in QR')),
        body: Stack(alignment: Alignment.center, children: [
          MobileScanner(onDetect: (cap) {
            final v = cap.barcodes.firstOrNull?.rawValue;
            if (v != null && !done) { done = true; Navigator.pop(context, v); }
          }),
          Container(width: 250, height: 250, decoration: BoxDecoration(border: Border.all(color: Colors.white, width: 3), borderRadius: BorderRadius.circular(24))),
          const Positioned(bottom: 48, child: Text('Point at the QR code on CoreOps web', style: TextStyle(color: Colors.white))),
        ]),
      );
}
