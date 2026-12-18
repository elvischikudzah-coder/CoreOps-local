// Sign in: company email and password (same rules as the web), or a one-time code / QR code
// made on the web (Settings → Security → Vantora mobile app). Then a new password if the server
// asks for one (first sign-in with a temporary password).
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/ui/theme.dart';

class SignInScreen extends StatefulWidget {
  const SignInScreen({super.key});
  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends State<SignInScreen> {
  final server = TextEditingController(text: Session.i.server ?? '');
  final email = TextEditingController(text: Session.i.lastEmail ?? '');
  final password = TextEditingController();
  final code = TextEditingController();
  final otp = TextEditingController();
  bool busy = false, hide = true, withCode = false, pasted = false, askOtp = false;
  String? error;

  @override
  void initState() {
    super.initState();
    _fromClipboard();
  }

  /// A sign-in code that was copied (from the web, a message or an email) is filled in by itself.
  Future<void> _fromClipboard() async {
    try {
      final text = (await Clipboard.getData(Clipboard.kTextPlain))?.text?.trim() ?? '';
      final m = RegExp(r'\b([A-HJKMNP-Z2-9]{5})-?([A-HJKMNP-Z2-9]{5})\b').firstMatch(text.toUpperCase());
      if (m == null || !mounted) return;
      setState(() { code.text = '${m[1]}-${m[2]}'; withCode = true; pasted = true; });
    } catch (_) {}
  }

  Future<void> _run(Future<void> Function() f) async {
    FocusScope.of(context).unfocus();
    if (server.text.trim().isEmpty) { setState(() => error = 'Enter the Vantora address your company gave you.'); return; }
    setState(() { busy = true; error = null; });
    try {
      await f();
    } on ApiError catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) setState(() => error = 'Something went wrong. Try again.');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _password() async {
    if (email.text.trim().isEmpty || password.text.isEmpty) { setState(() => error = 'Enter your work email and password.'); return; }
    if (askOtp && otp.text.trim().length < 6) { setState(() => error = 'Type the 6-digit code from your authenticator app.'); return; }
    await _run(() async {
      final done = await Session.i.signInWithPassword(server.text, email.text, password.text, otp: askOtp ? otp.text.trim() : null);
      if (!done && mounted) setState(() { askOtp = true; otp.clear(); });
    });
  }

  Future<void> _code() async {
    final c = code.text.replaceAll(RegExp(r'\s'), '').toUpperCase();
    if (c.isEmpty) { setState(() => error = 'Type the code, or scan the QR code.'); return; }
    await _run(() => Session.i.signIn(server.text, c));
  }

  Future<void> _scan() async {
    final raw = await Navigator.push<String>(context, MaterialPageRoute(builder: (_) => const _QrScanner()));
    if (raw == null || !mounted) return;
    try {
      final j = jsonDecode(raw) as Map<String, dynamic>;
      if (j['vantora'] != 'signin') throw const FormatException();
      server.text = '${j['server']}';
      code.text = '${j['code']}';
      await _code();
    } catch (_) {
      setState(() => error = 'That isn’t a Vantora sign-in code. On the web, open Settings → Security → Vantora mobile app.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(24, 24, 24, 32),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: AutofillGroup(
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  const _Mark(),
                  const SizedBox(height: 28),
                  Text('Sign in to Vantora', style: t.textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w700)),
                  const SizedBox(height: 6),
                  Text(withCode ? 'Use the code from Vantora on the web, or from your Company Admin.' : 'Use your work email and password.',
                      style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant)),
                  const SizedBox(height: 24),
                  TextField(
                    controller: server,
                    keyboardType: TextInputType.url,
                    autocorrect: false,
                    decoration: const InputDecoration(labelText: 'Vantora address', hintText: 'e.g. 192.168.1.80:8080', prefixIcon: Icon(Icons.dns_outlined)),
                  ),
                  const SizedBox(height: 12),
                  if (!withCode) ...[
                    TextField(
                      controller: email,
                      keyboardType: TextInputType.emailAddress,
                      autocorrect: false,
                      autofillHints: const [AutofillHints.email],
                      decoration: const InputDecoration(labelText: 'Work email', prefixIcon: Icon(Icons.mail_outline)),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: password,
                      obscureText: hide,
                      autofillHints: const [AutofillHints.password],
                      onSubmitted: (_) => _password(),
                      decoration: InputDecoration(
                        labelText: 'Password',
                        prefixIcon: const Icon(Icons.lock_outline),
                        suffixIcon: IconButton(tooltip: hide ? 'Show password' : 'Hide password', icon: Icon(hide ? Icons.visibility_outlined : Icons.visibility_off_outlined), onPressed: () => setState(() => hide = !hide)),
                      ),
                    ),
                    if (askOtp) ...[
                      const SizedBox(height: 12),
                      TextField(
                        controller: otp,
                        autofocus: true,
                        autocorrect: false,
                        autofillHints: const [AutofillHints.oneTimeCode],
                        onSubmitted: (_) => _password(),
                        decoration: const InputDecoration(labelText: 'Code from your authenticator app', helperText: 'Or one of your recovery codes', prefixIcon: Icon(Icons.pin_outlined)),
                      ),
                    ],
                  ] else ...[
                    OutlinedButton.icon(onPressed: busy ? null : _scan, icon: const Icon(Icons.qr_code_scanner), label: const Text('Scan QR code')),
                    const SizedBox(height: 12),
                    TextField(
                      controller: code,
                      textCapitalization: TextCapitalization.characters,
                      autocorrect: false,
                      textAlign: TextAlign.center,
                      style: const TextStyle(fontSize: 20, letterSpacing: 4, fontWeight: FontWeight.w600),
                      onSubmitted: (_) => _code(),
                      decoration: InputDecoration(labelText: 'Or type the code', helperText: pasted ? 'Filled in from the code you copied' : null),
                    ),
                  ],
                  if (error != null) Padding(
                    padding: const EdgeInsets.only(top: 14),
                    child: Text(error!, style: TextStyle(color: t.colorScheme.error)),
                  ),
                  const SizedBox(height: 20),
                  FilledButton(
                    onPressed: busy ? null : (withCode ? _code : _password),
                    child: busy ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4)) : const Text('Sign in'),
                  ),
                  const SizedBox(height: 8),
                  TextButton(
                    onPressed: busy ? null : () => setState(() { withCode = !withCode; error = null; }),
                    child: Text(withCode ? 'Sign in with email and password' : 'Sign in with a code instead'),
                  ),
                ]),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Opened from a sign-in link: signs in with its code straight away, then shows the app.
class LinkSignIn extends StatefulWidget {
  final String server, code;
  const LinkSignIn({super.key, required this.server, required this.code});
  @override
  State<LinkSignIn> createState() => _LinkSignInState();
}

class _LinkSignInState extends State<LinkSignIn> {
  String? problem;

  @override
  void initState() {
    super.initState();
    if (Session.i.signedIn) {
      problem = 'You’re already signed in as ${Session.i.name}. Sign out first to use this link.';
    } else if (widget.server.isEmpty || widget.code.isEmpty) {
      problem = 'This sign-in link isn’t complete. Ask for a new one.';
    } else {
      _go();
    }
  }

  Future<void> _go() async {
    try {
      await Session.i.signIn(widget.server, widget.code);
      if (mounted) Navigator.of(context).popUntil((r) => r.isFirst);
    } on ApiError catch (e) {
      if (mounted) setState(() => problem = e.message);
    } catch (_) {
      if (mounted) setState(() => problem = 'Something went wrong. Try again, or type the code.');
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(),
        body: Center(child: Padding(
          padding: const EdgeInsets.all(32),
          child: problem == null
              ? const Column(mainAxisSize: MainAxisSize.min, children: [CircularProgressIndicator(), SizedBox(height: 16), Text('Signing you in…')])
              : Column(mainAxisSize: MainAxisSize.min, children: [
                  Text(problem!, textAlign: TextAlign.center),
                  const SizedBox(height: 16),
                  FilledButton(onPressed: () => Navigator.of(context).popUntil((r) => r.isFirst), child: const Text('OK')),
                ]),
        )),
      );
}

/// The Vantora mark: a navy tile with a V.
class _Mark extends StatelessWidget {
  const _Mark();
  @override
  Widget build(BuildContext context) => Align(
        alignment: Alignment.centerLeft,
        child: Container(
          width: 56, height: 56,
          decoration: BoxDecoration(gradient: const LinearGradient(colors: [kNavy, kBlue], begin: Alignment.topLeft, end: Alignment.bottomRight), borderRadius: BorderRadius.circular(16)),
          alignment: Alignment.center,
          child: const Text('V', style: TextStyle(color: Colors.white, fontSize: 30, fontWeight: FontWeight.w800)),
        ),
      );
}

class _QrScanner extends StatefulWidget {
  const _QrScanner();
  @override
  State<_QrScanner> createState() => _QrScannerState();
}

class _QrScannerState extends State<_QrScanner> {
  bool done = false;
  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: Colors.black,
        appBar: AppBar(backgroundColor: Colors.black, foregroundColor: Colors.white, title: const Text('Scan sign-in code', style: TextStyle(color: Colors.white, fontSize: 18))),
        body: Stack(alignment: Alignment.center, children: [
          MobileScanner(onDetect: (cap) {
            final v = cap.barcodes.firstOrNull?.rawValue;
            if (v == null || done) return;
            done = true;
            Navigator.pop(context, v);
          }),
          Container(width: 240, height: 240, decoration: BoxDecoration(border: Border.all(color: Colors.white, width: 2), borderRadius: BorderRadius.circular(20))),
          const Positioned(bottom: 48, child: Text('Point at the QR code on Vantora web', style: TextStyle(color: Colors.white))),
        ]),
      );
}

/// The server asked for a new password (first sign-in with a temporary one).
class NewPasswordScreen extends StatefulWidget {
  const NewPasswordScreen({super.key});
  @override
  State<NewPasswordScreen> createState() => _NewPasswordScreenState();
}

class _NewPasswordScreenState extends State<NewPasswordScreen> {
  final current = TextEditingController(), next = TextEditingController(), again = TextEditingController();
  bool busy = false;
  String? error;

  Future<void> _save() async {
    if (next.text.length < 10) { setState(() => error = 'Use at least 10 characters.'); return; }
    if (next.text != again.text) { setState(() => error = 'The new passwords don’t match.'); return; }
    setState(() { busy = true; error = null; });
    try {
      await Session.i.changePassword(current.text, next.text);
    } on ApiError catch (e) {
      if (mounted) setState(() => error = e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Choose a new password'), actions: [TextButton(onPressed: Session.i.signOut, child: const Text('Sign out'))]),
      body: ListView(padding: const EdgeInsets.all(24), children: [
        Text('Your password was temporary. Choose your own to carry on.', style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant)),
        const SizedBox(height: 20),
        TextField(controller: current, obscureText: true, decoration: const InputDecoration(labelText: 'Temporary password')),
        const SizedBox(height: 12),
        TextField(controller: next, obscureText: true, decoration: const InputDecoration(labelText: 'New password', helperText: 'At least 10 characters, with letters and numbers')),
        const SizedBox(height: 12),
        TextField(controller: again, obscureText: true, decoration: const InputDecoration(labelText: 'New password again')),
        if (error != null) Padding(padding: const EdgeInsets.only(top: 14), child: Text(error!, style: TextStyle(color: t.colorScheme.error))),
        const SizedBox(height: 20),
        FilledButton(onPressed: busy ? null : _save, child: busy ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4)) : const Text('Save password')),
      ]),
    );
  }
}
