// Vantora's own certificate authority (HTTPS on the office network; made by the Vantora server,
// and it can only vouch for private network addresses and localhost).
//
// The app's own requests trust it directly. The page itself is shown by WebView2, which trusts
// what Windows trusts: the CA is added once to this Windows user's trusted certificates
// (Windows asks to confirm). Nothing is changed for other users of the computer.
import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';

class VantoraTrust {
  static Future<void> setUp() async {
    final String pem;
    try {
      pem = await rootBundle.loadString('assets/vantora-ca.pem');
      SecurityContext.defaultContext.setTrustedCertificatesBytes(utf8.encode(pem));
    } catch (_) {
      return;
    }
    if (!Platform.isWindows) return;
    try {
      final file = File('${Directory.systemTemp.path}${Platform.pathSeparator}vantora-ca.crt');
      await file.writeAsString(pem);
      // Already trusted? (same thumbprint in the current user's Trusted Root store)
      final check = await Process.run('powershell', [
        '-NoProfile', '-NonInteractive', '-Command',
        "\$c = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2('${file.path}'); if (Test-Path (\"Cert:\\CurrentUser\\Root\\\" + \$c.Thumbprint)) { exit 0 } else { exit 3 }",
      ]);
      if (check.exitCode == 3) {
        await Process.run('certutil', ['-user', '-addstore', 'Root', file.path]);
      }
    } catch (_) {
      // Not fatal: the connect screen explains if the page can't be opened.
    }
  }
}
