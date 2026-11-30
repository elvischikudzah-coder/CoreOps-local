// A CoreOps web page inside the app (for modules without a native screen yet). It uses the app's
// own sign-in: the app session is set as the page's session cookie, so there is no second login.
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:webview_flutter/webview_flutter.dart';

import 'package:coreops/core/api/api.dart';
import 'package:coreops/core/ui/glass.dart';
import 'package:coreops/core/ui/logo.dart';
import 'package:coreops/core/ui/theme.dart';

class WebModule extends StatefulWidget {
  final String title, path;
  const WebModule({super.key, required this.title, required this.path});
  @override
  State<WebModule> createState() => _WebModuleState();
}

class _WebModuleState extends State<WebModule> {
  late final WebViewController web;
  bool loading = true;
  String? error;

  @override
  void initState() {
    super.initState();
    final server = Uri.parse(Session.i.server!);
    web = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(Colors.transparent)
      ..setNavigationDelegate(NavigationDelegate(
        onPageFinished: (_) { if (mounted) setState(() => loading = false); },
        onWebResourceError: (e) { if (e.isForMainFrame ?? true) { if (mounted) setState(() { loading = false; error = e.description; }); } },
        onNavigationRequest: (r) {
          final u = Uri.parse(r.url);
          if (u.host == server.host && u.port == server.port) return NavigationDecision.navigate;
          launchUrl(u, mode: LaunchMode.externalApplication); // other sites, mailto:, tel:
          return NavigationDecision.prevent;
        },
      ));
    _open(server);
  }

  Future<void> _open(Uri server) async {
    final token = (Session.i.token ?? '').replaceFirst('app_', '');
    await WebViewCookieManager().setCookie(WebViewCookie(name: 'coreops_session', value: token, domain: server.host, path: '/'));
    // ?app=1: the page is drawn in the app's look (no web sidebar/top bar), light or dark as the phone is.
    final dark = WidgetsBinding.instance.platformDispatcher.platformBrightness == Brightness.dark;
    final sep = widget.path.contains('?') ? '&' : '?';
    await web.loadRequest(Uri.parse('${Session.i.server}${widget.path}${sep}app=1&theme=${dark ? 'dark' : 'light'}'));
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: SafeArea(
        bottom: false,
        child: Column(children: [
          GlassHeader(title: widget.title, trailing: RoundButton(icon: Icons.refresh, tooltip: 'Reload', onTap: () { setState(() { loading = true; error = null; }); web.reload(); })),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 0),
              child: ClipRRect(
                borderRadius: const BorderRadius.vertical(top: Radius.circular(26)),
                child: Stack(children: [
                  WebViewWidget(controller: web),
                  if (loading) ColoredBox(color: C.of(context).page, child: Center(child: LogoLoader(size: 48))),
                  if (error != null) ColoredBox(color: c.page, child: Center(child: Padding(padding: const EdgeInsets.all(24),
                      child: Text('This page couldn’t be opened. Check your connection and try again.\n\n$error', textAlign: TextAlign.center, style: TextStyle(color: c.ink2))))),
                ]),
              ),
            ),
          ),
        ]),
      ),
    );
  }
}
