// Sign in: company email + password (same rules as the web), or a one-time code / QR for setting
// up a company phone. Then: a new password if the server asks for one, and fingerprint / face
// unlock every time the app opens.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:local_auth/local_auth.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/core/ui/glass.dart';
import 'package:vantora/core/ui/logo.dart';
import 'package:vantora/core/ui/theme.dart';

class SignIn extends StatefulWidget {
  final VoidCallback onSignedIn;
  const SignIn({super.key, required this.onSignedIn});
  @override
  State<SignIn> createState() => _SignInState();
}

class _SignInState extends State<SignIn> {
  final server = TextEditingController(text: Session.i.server ?? 'http://localhost:8080');
  final email = TextEditingController(text: Session.i.lastEmail ?? '');
  final password = TextEditingController();
  bool busy = false, showPw = false, showServer = Session.i.server == null, ok = false;
  String? error;
  /// Wrong details: fields red and a warning at the top; right ones: green, then in.
  FieldState? get state => error != null ? FieldState.error : ok ? FieldState.success : null;

  Future<void> _signIn() async {
    if (email.text.trim().isEmpty || password.text.isEmpty) { setState(() => error = 'Enter your company email and password.'); return; }
    setState(() { busy = true; error = null; });
    try {
      await Session.i.signInWithPassword(server.text, email.text, password.text);
      if (mounted) setState(() => ok = true);
      await Future.delayed(const Duration(milliseconds: 650));
      widget.onSignedIn();
    } on ApiError catch (e) {
      setState(() { error = e.message; if (e.offline) showServer = true; });
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(24, 40, 24, 24), children: [
          const Center(child: VantoraMark(size: 64)),
          const SizedBox(height: 26),
          Text('Welcome back', textAlign: TextAlign.center, style: TextStyle(fontSize: 34, fontWeight: FontWeight.w300, color: c.inkStrong, letterSpacing: -.5)),
          const SizedBox(height: 8),
          Text('Sign in with your company email.', textAlign: TextAlign.center, style: TextStyle(fontSize: 14, color: c.ink2)),
          const SizedBox(height: 22),
          if (error != null) ...[StateBanner(state: FieldState.error, title: 'Couldn’t sign you in', message: error), const SizedBox(height: 12)],
          if (ok) ...[const StateBanner(state: FieldState.success, title: 'Signed in', message: 'Opening Vantora…'), const SizedBox(height: 12)],
          Glass(child: AutofillGroup(child: Column(children: [
            TextField(controller: email, keyboardType: TextInputType.emailAddress, autocorrect: false, autofillHints: const [AutofillHints.email, AutofillHints.username],
                textInputAction: TextInputAction.next, onChanged: (_) { if (error != null) setState(() => error = null); },
                decoration: withState(context, const InputDecoration(labelText: 'Company email', prefixIcon: Icon(Icons.alternate_email)), state)),
            const SizedBox(height: 12),
            TextField(controller: password, obscureText: !showPw, autofillHints: const [AutofillHints.password], onSubmitted: (_) => _signIn(),
                onChanged: (_) { if (error != null) setState(() => error = null); },
                decoration: withState(context, InputDecoration(labelText: 'Password', prefixIcon: const Icon(Icons.lock_outline),
                    suffixIcon: IconButton(icon: Icon(showPw ? Icons.visibility_off_outlined : Icons.visibility_outlined), onPressed: () => setState(() => showPw = !showPw))), state)),
            if (showServer) ...[
              const SizedBox(height: 12),
              TextField(controller: server, keyboardType: TextInputType.url, autocorrect: false,
                  decoration: const InputDecoration(labelText: 'Vantora address', hintText: 'vantora.yourcompany.co.zw', prefixIcon: Icon(Icons.dns_outlined))),
            ],
          ]))),
          const SizedBox(height: 20),
          FilledButton(onPressed: busy || ok ? null : _signIn,
              child: busy ? SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2, color: c.onPrimary)) : Text(ok ? 'Signed in' : 'Sign in')),
          const SizedBox(height: 10),
          OutlinedButton.icon(onPressed: busy ? null : () => Navigator.push(context, MaterialPageRoute(builder: (_) => CodeSignIn(onSignedIn: widget.onSignedIn))),
              icon: const Icon(Icons.qr_code_scanner), label: const Text('Sign in with a code')),
          const SizedBox(height: 18),
          Row(mainAxisAlignment: MainAxisAlignment.center, children: [
            if (!showServer) TextButton(onPressed: () => setState(() => showServer = true), child: Text('Change server', style: TextStyle(color: c.ink2, fontSize: 13))),
          ]),
          Text('Forgot your password? Reset it on Vantora on the web, or ask your Company Admin.', textAlign: TextAlign.center, style: TextStyle(color: c.ink3, fontSize: 12)),
        ]),
      ),
    );
  }
}

/// One-time code: scan the QR from Vantora on the web, or type the code (company phones).
class CodeSignIn extends StatefulWidget {
  final VoidCallback onSignedIn;
  const CodeSignIn({super.key, required this.onSignedIn});
  @override
  State<CodeSignIn> createState() => _CodeSignInState();
}

class _CodeSignInState extends State<CodeSignIn> {
  final server = TextEditingController(text: Session.i.server ?? 'http://localhost:8080');
  final code = TextEditingController();
  bool busy = false;
  String? error;

  Future<void> _go(String s, String cd) async {
    setState(() { busy = true; error = null; });
    try {
      await Session.i.signIn(s, cd);
      if (mounted) Navigator.pop(context);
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
      if (j['vantora'] != 'signin') throw const FormatException();
      server.text = j['server'] as String;
      code.text = j['code'] as String;
      await _go(server.text, code.text);
    } catch (_) {
      setState(() => error = 'That isn’t a Vantora sign-in code. On the web, open Settings → Security → Vantora mobile app.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return GlassPage(
      title: 'Sign in with a code',
      padding: const EdgeInsets.fromLTRB(24, 0, 24, 24),
      children: [
        Text('Scan the QR code from Vantora on the web (Settings → Security → Vantora mobile app), or type the code your Company Admin gave you.',
            textAlign: TextAlign.center, style: TextStyle(color: c.ink2, height: 1.45)),
        const SizedBox(height: 22),
        FilledButton.icon(onPressed: busy ? null : _scan, icon: const Icon(Icons.qr_code_scanner), label: const Text('Scan QR code')),
        const SizedBox(height: 22),
        Glass(child: Column(children: [
          TextField(controller: code, textCapitalization: TextCapitalization.characters, autocorrect: false, textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 20, letterSpacing: 4, fontFamily: 'monospace'), decoration: const InputDecoration(hintText: 'XXXXX-XXXXX')),
          const SizedBox(height: 12),
          TextField(controller: server, keyboardType: TextInputType.url, autocorrect: false, decoration: const InputDecoration(labelText: 'Vantora address', prefixIcon: Icon(Icons.dns_outlined))),
        ])),
        if (error != null) Padding(padding: const EdgeInsets.only(top: 12), child: Text(error!, style: TextStyle(color: c.error, fontSize: 13))),
        const SizedBox(height: 18),
        OutlinedButton(onPressed: busy ? null : () => _go(server.text, code.text), child: const Text('Sign in')),
      ],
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
        appBar: AppBar(backgroundColor: Colors.black, foregroundColor: Colors.white, title: const Text('Scan sign-in QR', style: TextStyle(color: Colors.white, fontSize: 18))),
        body: Stack(alignment: Alignment.center, children: [
          MobileScanner(onDetect: (cap) {
            final v = cap.barcodes.firstOrNull?.rawValue;
            if (v != null && !done) { done = true; Navigator.pop(context, v); }
          }),
          Container(width: 250, height: 250, decoration: BoxDecoration(border: Border.all(color: Colors.white, width: 3), borderRadius: BorderRadius.circular(28))),
          const Positioned(bottom: 48, child: Text('Point at the QR code on Vantora web', style: TextStyle(color: Colors.white))),
        ]),
      );
}

/// First sign-in with a temporary password: choose your own.
class ChangePasswordScreen extends StatefulWidget {
  const ChangePasswordScreen({super.key});
  @override
  State<ChangePasswordScreen> createState() => _ChangePasswordScreenState();
}

class _ChangePasswordScreenState extends State<ChangePasswordScreen> {
  final current = TextEditingController(), next = TextEditingController(), again = TextEditingController();
  bool busy = false;
  String? error;

  Future<void> _save() async {
    if (next.text.length < 10 || !next.text.contains(RegExp(r'[A-Za-z]')) || !next.text.contains(RegExp(r'\d'))) {
      setState(() => error = 'Use at least 10 characters with letters and numbers.');
      return;
    }
    if (next.text != again.text) { setState(() => error = 'The new passwords don’t match.'); return; }
    setState(() { busy = true; error = null; });
    try {
      await Session.i.changePassword(current.text, next.text);
    } on ApiError catch (e) {
      setState(() => error = e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: SafeArea(child: ListView(padding: const EdgeInsets.fromLTRB(24, 40, 24, 24), children: [
        const Center(child: VantoraMark(size: 56)),
        const SizedBox(height: 22),
        Text('Choose your password', textAlign: TextAlign.center, style: TextStyle(fontSize: 30, fontWeight: FontWeight.w300, color: c.inkStrong)),
        const SizedBox(height: 8),
        Text('You signed in with a temporary password. Set your own to continue.', textAlign: TextAlign.center, style: TextStyle(color: c.ink2)),
        const SizedBox(height: 26),
        Glass(child: Column(children: [
          TextField(controller: current, obscureText: true, decoration: const InputDecoration(labelText: 'Temporary password', prefixIcon: Icon(Icons.lock_clock_outlined))),
          const SizedBox(height: 12),
          TextField(controller: next, obscureText: true, decoration: const InputDecoration(labelText: 'New password', prefixIcon: Icon(Icons.lock_outline))),
          const SizedBox(height: 12),
          TextField(controller: again, obscureText: true, onSubmitted: (_) => _save(), decoration: const InputDecoration(labelText: 'New password again', prefixIcon: Icon(Icons.lock_outline))),
        ])),
        if (error != null) Padding(padding: const EdgeInsets.only(top: 12), child: Text(error!, style: TextStyle(color: c.error, fontSize: 13))),
        const SizedBox(height: 20),
        FilledButton(onPressed: busy ? null : _save, child: const Text('Save password')),
        TextButton(onPressed: () => Session.i.signOut(), child: Text('Sign out', style: TextStyle(color: c.ink2))),
      ])),
    );
  }
}

/// Fingerprint / face unlock when the app opens.
class LockScreen extends StatefulWidget {
  final VoidCallback onUnlocked;
  const LockScreen({super.key, required this.onUnlocked});
  @override
  State<LockScreen> createState() => _LockScreenState();
}

class _LockScreenState extends State<LockScreen> {
  final auth = LocalAuthentication();
  String? error;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _unlock());
  }

  Future<void> _unlock() async {
    try {
      final ok = await auth.authenticate(localizedReason: 'Unlock Vantora');
      if (ok) widget.onUnlocked();
    } catch (e) {
      // No fingerprint / face set up on this phone: don't lock people out.
      if (!await canUseBiometrics()) { widget.onUnlocked(); return; }
      if (mounted) setState(() => error = 'Couldn’t confirm it’s you. Try again.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: SafeArea(child: Padding(padding: const EdgeInsets.all(24), child: SizedBox(width: double.infinity, child: Column(children: [
        const Spacer(),
        const VantoraMark(size: 64),
        const SizedBox(height: 22),
        Text('Vantora is locked', textAlign: TextAlign.center, style: TextStyle(fontSize: 30, fontWeight: FontWeight.w300, color: c.inkStrong)),
        const SizedBox(height: 8),
        Text(Session.i.name, style: TextStyle(color: c.ink2)),
        const SizedBox(height: 30),
        RoundButton(icon: Icons.fingerprint, size: 76, filled: true, tooltip: 'Unlock', onTap: _unlock),
        const SizedBox(height: 12),
        Text(error ?? 'Use your fingerprint or face', style: TextStyle(color: error == null ? c.ink2 : c.error)),
        const Spacer(),
        TextButton(onPressed: () => Session.i.signOut(), child: Text('Sign in with password instead', style: TextStyle(color: c.ink2))),
      ])))),
    );
  }
}

Future<bool> canUseBiometrics() async {
  try {
    final a = LocalAuthentication();
    return await a.isDeviceSupported() && await a.canCheckBiometrics && (await a.getAvailableBiometrics()).isNotEmpty;
  } catch (_) {
    return false;
  }
}
