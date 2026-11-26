// The main window: a slim toolbar and the CoreOps web app in the system browser engine.
import 'dart:async';
import 'dart:collection';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';
import 'package:url_launcher/url_launcher.dart';

import 'logo.dart';
import 'notify.dart';
import 'settings.dart';
import 'theme.dart';

/// Runs in every CoreOps page before it starts:
///  • keeps download links alive long enough for the app to save them (the web app frees them at once);
///  • passes desktop shortcuts (zoom, reload, back/forward) to the app, since key presses inside the
///    page never reach Flutter.
const _pageScript = r'''
(() => {
  if (window.__coreopsDesktop) return;
  window.__coreopsDesktop = true;
  document.documentElement.dataset.desktop = '1';
  const revoke = URL.revokeObjectURL.bind(URL);
  URL.revokeObjectURL = (u) => setTimeout(() => revoke(u), 120000);
  window.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    let k = null;
    if (mod && (e.key === '=' || e.key === '+')) k = 'zoomIn';
    else if (mod && e.key === '-') k = 'zoomOut';
    else if (mod && e.key === '0') k = 'zoomReset';
    else if (mod && !e.shiftKey && e.key.toLowerCase() === 'r') k = 'reload';
    else if ((e.altKey && e.key === 'ArrowLeft') || (e.metaKey && e.key === '[')) k = 'back';
    else if ((e.altKey && e.key === 'ArrowRight') || (e.metaKey && e.key === ']')) k = 'forward';
    else if (e.key === 'F5') k = 'reload';
    else if (e.altKey && e.key === 'Home') k = 'home';
    if (k && window.flutter_inappwebview) { e.preventDefault(); window.flutter_inappwebview.callHandler('desktopKey', k); }
  }, true);
  // Mouse side buttons (back / forward), like in a browser.
  const side = (e) => {
    if (e.button !== 3 && e.button !== 4) return;
    e.preventDefault();
    if (e.type === 'mouseup' && window.flutter_inappwebview) window.flutter_inappwebview.callHandler('desktopKey', e.button === 3 ? 'back' : 'forward');
  };
  window.addEventListener('mousedown', side, true);
  window.addEventListener('mouseup', side, true);
})();
''';

/// Reads a URL through the signed-in page (same cookies) and returns it as a data: URL.
const _fetchAsData = r'''
const r = await fetch(url, { credentials: 'include' });
if (!r.ok) throw new Error('HTTP ' + r.status);
const b = await r.blob();
const data = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(b); });
return { data, disposition: r.headers.get('content-disposition') || '' };
''';

const _unreadNotifications = r'''
const r = await fetch('/api/notifications?unread=true', { credentials: 'include' });
if (!r.ok) return null;
return await r.json();
''';

class Shell extends StatefulWidget {
  final String server;
  final VoidCallback onChangeServer;
  const Shell({super.key, required this.server, required this.onChangeServer});
  @override
  State<Shell> createState() => _ShellState();
}

class _ShellState extends State<Shell> {
  InAppWebViewController? web;
  double progress = 0;
  String title = 'CoreOps';
  bool canBack = false, canForward = false;
  bool offline = false;
  double zoom = Settings.zoom;
  Timer? _retry, _poll;

  Uri get _origin => Uri.parse(widget.server);
  bool _sameOrigin(Uri? u) => u != null && u.scheme == _origin.scheme && u.host == _origin.host && u.port == _origin.port;

  @override
  void initState() {
    super.initState();
    DesktopNotifications.onOpen = (link) {
      if (link != null && link.startsWith('/')) web?.loadUrl(urlRequest: URLRequest(url: WebUri('${widget.server}$link')));
    };
    _poll = Timer.periodic(const Duration(seconds: 60), (_) => _checkNotifications());
  }

  @override
  void dispose() {
    _retry?.cancel();
    _poll?.cancel();
    super.dispose();
  }

  // ---------------------------------------------------------------- navigation & zoom

  Future<void> _refreshNav() async {
    final b = await web?.canGoBack() ?? false, f = await web?.canGoForward() ?? false;
    if (mounted) setState(() { canBack = b; canForward = f; });
  }

  Future<void> _applyZoom() async => web?.evaluateJavascript(source: "document.documentElement.style.zoom = '$zoom'");

  Future<void> _setZoom(double z) async {
    zoom = (z.clamp(0.6, 1.8) * 10).round() / 10;
    await Settings.setZoom(zoom);
    await _applyZoom();
    if (mounted) setState(() {});
  }

  void _key(String k) {
    switch (k) {
      case 'zoomIn': _setZoom(zoom + 0.1);
      case 'zoomOut': _setZoom(zoom - 0.1);
      case 'zoomReset': _setZoom(1.0);
      case 'reload': web?.reload();
      case 'back': web?.goBack();
      case 'forward': web?.goForward();
      case 'home': web?.loadUrl(urlRequest: URLRequest(url: WebUri('${widget.server}/')));
    }
  }

  // ---------------------------------------------------------------- offline

  void _wentOffline() {
    if (!mounted) return;
    setState(() => offline = true);
    _retry?.cancel();
    _retry = Timer.periodic(const Duration(seconds: 8), (_) => _tryReconnect());
  }

  Future<void> _tryReconnect() async {
    try {
      final r = await http.get(Uri.parse('${widget.server}/map/local.json')).timeout(const Duration(seconds: 5));
      if (r.statusCode == 200) {
        _retry?.cancel();
        if (mounted) setState(() => offline = false);
        await web?.reload();
      }
    } catch (_) {/* still offline */}
  }

  // ---------------------------------------------------------------- downloads

  Future<void> _download(Uri url, String? suggested) async {
    _toast('Downloading…');
    try {
      final res = await web?.callAsyncJavaScript(functionBody: _fetchAsData, arguments: {'url': url.toString()});
      if (res == null || res.error != null || res.value == null) throw Exception(res?.error ?? 'no data');
      final v = Map<String, dynamic>.from(res.value as Map);
      final data = v['data'] as String;
      final bytes = base64Decode(data.substring(data.indexOf(',') + 1));
      var name = suggested ?? '';
      final m = RegExp(r'filename\*?="?([^";]+)"?').firstMatch(v['disposition'] as String? ?? '');
      if (name.isEmpty && m != null) name = Uri.decodeComponent(m.group(1)!);
      if (name.isEmpty) name = url.pathSegments.isNotEmpty ? url.pathSegments.last : 'download';
      name = name.replaceAll(RegExp(r'[\\/:*?"<>|]'), '_');
      final dir = await getDownloadsDirectory() ?? await getApplicationDocumentsDirectory();
      var file = File('${dir.path}${Platform.pathSeparator}$name');
      final dot = name.lastIndexOf('.');
      for (var i = 1; await file.exists(); i++) {
        final n = dot > 0 ? '${name.substring(0, dot)} ($i)${name.substring(dot)}' : '$name ($i)';
        file = File('${dir.path}${Platform.pathSeparator}$n');
      }
      await file.writeAsBytes(bytes);
      _toast('Saved to Downloads: ${file.uri.pathSegments.last}', action: SnackBarAction(label: 'Open', onPressed: () => launchUrl(Uri.file(file.path))));
    } catch (e) {
      _toast('The download failed. Try again.');
    }
  }

  // ---------------------------------------------------------------- notifications

  Future<void> _checkNotifications() async {
    if (web == null || offline) return;
    try {
      final res = await web!.callAsyncJavaScript(functionBody: _unreadNotifications);
      final items = (res?.value is Map) ? ((res!.value as Map)['items'] as List? ?? const []) : const [];
      final seen = Settings.seenNotifications;
      var changed = false;
      for (final raw in items.take(5)) {
        final n = Map<String, dynamic>.from(raw as Map);
        final id = n['id']?.toString() ?? '';
        if (id.isEmpty || seen.contains(id)) continue;
        seen.add(id);
        changed = true;
        await DesktopNotifications.show(id.hashCode & 0x7fffffff, n['title']?.toString() ?? 'CoreOps', n['body']?.toString() ?? '', n['link']?.toString());
      }
      if (changed) await Settings.setSeenNotifications(seen);
    } catch (_) {/* signed out or page not ready */}
  }

  // ---------------------------------------------------------------- pop-ups (target=_blank)

  Future<bool> _popup(CreateWindowAction a) async {
    final u = a.request.url;
    if (u != null && !_sameOrigin(u) && (u.scheme == 'http' || u.scheme == 'https')) {
      await launchUrl(u, mode: LaunchMode.externalApplication);
      return false;
    }
    if (!mounted) return false;
    showDialog(
      context: context,
      builder: (ctx) {
        final size = MediaQuery.of(ctx).size;
        return Dialog(
          insetPadding: const EdgeInsets.all(32),
          clipBehavior: Clip.antiAlias,
          child: SizedBox(
            width: size.width * 0.8,
            height: size.height * 0.85,
            child: Column(children: [
              Align(alignment: Alignment.centerRight, child: IconButton(tooltip: 'Close', icon: const Icon(Icons.close), onPressed: () => Navigator.pop(ctx))),
              Expanded(child: InAppWebView(windowId: a.windowId, initialSettings: InAppWebViewSettings(useOnDownloadStart: true),
                onDownloadStartRequest: (c, r) => _download(r.url, r.suggestedFilename))),
            ]),
          ),
        );
      },
    );
    return true;
  }

  void _toast(String msg, {SnackBarAction? action}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(msg), action: action, width: 420, duration: const Duration(seconds: 5)));
  }

  // ---------------------------------------------------------------- UI

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final shell = Scaffold(
      body: Column(children: [
        _Toolbar(
          title: title, host: _origin.host + (_origin.hasPort ? ':${_origin.port}' : ''), offline: offline, progress: progress, zoom: zoom,
          canBack: canBack, canForward: canForward,
          onBack: () => web?.goBack(), onForward: () => web?.goForward(), onReload: () => web?.reload(),
          onHome: () => web?.loadUrl(urlRequest: URLRequest(url: WebUri('${widget.server}/'))),
          onZoom: (d) => d == 0 ? _setZoom(1.0) : _setZoom(zoom + d),
          onOpenInBrowser: () async { final u = await web?.getUrl(); if (u != null) launchUrl(u, mode: LaunchMode.externalApplication); },
          onChangeServer: widget.onChangeServer,
        ),
        Expanded(
          child: Stack(children: [
            InAppWebView(
              initialUrlRequest: URLRequest(url: WebUri('${widget.server}/')),
              initialUserScripts: UnmodifiableListView([UserScript(source: _pageScript, injectionTime: UserScriptInjectionTime.AT_DOCUMENT_START)]),
              initialSettings: InAppWebViewSettings(
                useShouldOverrideUrlLoading: true,
                useOnDownloadStart: true,
                javaScriptCanOpenWindowsAutomatically: true,
                supportMultipleWindows: true,
                applicationNameForUserAgent: 'CoreOpsDesktop/1.0',
                // Laptop input: touchpad pinch-zoom, two-finger swipe back/forward, right-click menu.
                supportZoom: true,
                disableContextMenu: false,
                allowsBackForwardNavigationGestures: true,
                isInspectable: kDebugMode,
                transparentBackground: true,
              ),
              onWebViewCreated: (ctl) {
                web = ctl;
                ctl.addJavaScriptHandler(handlerName: 'desktopKey', callback: (args) { if (args.isNotEmpty) _key(args.first.toString()); return null; });
              },
              onProgressChanged: (_, p) => setState(() => progress = p / 100),
              onTitleChanged: (_, t) { if (t != null && t.isNotEmpty) setState(() => title = t); },
              onLoadStop: (_, _) { _applyZoom(); _refreshNav(); _checkNotifications(); },
              onUpdateVisitedHistory: (_, _, _) => _refreshNav(),
              onReceivedError: (_, req, err) { if (req.isForMainFrame ?? true) _wentOffline(); },
              shouldOverrideUrlLoading: (_, nav) async {
                final u = nav.request.url;
                if (u == null || _sameOrigin(u) || u.scheme == 'about' || u.scheme == 'blob' || u.scheme == 'data') return NavigationActionPolicy.ALLOW;
                // Anything else (other sites, mailto:, tel:) opens in the system's own app.
                await launchUrl(u, mode: LaunchMode.externalApplication);
                return NavigationActionPolicy.CANCEL;
              },
              onCreateWindow: (_, a) => _popup(a),
              onDownloadStartRequest: (_, r) => _download(r.url, r.suggestedFilename),
              // Location (map "Locate me", navigation), camera (receipt photos) and microphone: CoreOps pages only.
              onPermissionRequest: (_, req) async => PermissionResponse(
                resources: req.resources,
                action: _sameOrigin(req.origin) ? PermissionResponseAction.GRANT : PermissionResponseAction.DENY,
              ),
            ),
            if (offline) _Offline(server: widget.server, onRetry: _tryReconnect, onChangeServer: widget.onChangeServer),
          ]),
        ),
      ]),
      backgroundColor: c.frame,
    );
    if (!Platform.isMacOS) return shell;
    // macOS: the app's own menu bar.
    return PlatformMenuBar(menus: [
      PlatformMenu(label: 'CoreOps', menus: [
        PlatformMenuItemGroup(members: [PlatformMenuItem(label: 'Change server…', onSelected: widget.onChangeServer)]),
        const PlatformMenuItemGroup(members: [PlatformProvidedMenuItem(type: PlatformProvidedMenuItemType.hide), PlatformProvidedMenuItem(type: PlatformProvidedMenuItemType.quit)]),
      ]),
      PlatformMenu(label: 'View', menus: [
        PlatformMenuItem(label: 'Reload', onSelected: () => web?.reload()),
        PlatformMenuItem(label: 'Actual size', onSelected: () => _setZoom(1.0)),
        PlatformMenuItem(label: 'Zoom in', onSelected: () => _setZoom(zoom + 0.1)),
        PlatformMenuItem(label: 'Zoom out', onSelected: () => _setZoom(zoom - 0.1)),
        const PlatformProvidedMenuItem(type: PlatformProvidedMenuItemType.toggleFullScreen),
      ]),
      PlatformMenu(label: 'Go', menus: [
        PlatformMenuItem(label: 'Back', onSelected: () => web?.goBack()),
        PlatformMenuItem(label: 'Forward', onSelected: () => web?.goForward()),
        PlatformMenuItem(label: 'Home', onSelected: () => web?.loadUrl(urlRequest: URLRequest(url: WebUri('${widget.server}/')))),
      ]),
      const PlatformMenu(label: 'Window', menus: [PlatformProvidedMenuItem(type: PlatformProvidedMenuItemType.minimizeWindow), PlatformProvidedMenuItem(type: PlatformProvidedMenuItemType.zoomWindow)]),
    ], child: shell);
  }
}

class _Toolbar extends StatelessWidget {
  final String title, host;
  final bool offline, canBack, canForward;
  final double progress, zoom;
  final VoidCallback onBack, onForward, onReload, onHome, onOpenInBrowser, onChangeServer;
  final void Function(double delta) onZoom;
  const _Toolbar({required this.title, required this.host, required this.offline, required this.canBack, required this.canForward, required this.progress, required this.zoom,
      required this.onBack, required this.onForward, required this.onReload, required this.onHome, required this.onOpenInBrowser, required this.onChangeServer, required this.onZoom});

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    Widget btn(IconData i, String tip, VoidCallback? f) => IconButton(icon: Icon(i, size: 18), tooltip: tip, onPressed: f, color: c.inkBody, visualDensity: VisualDensity.compact);
    return Container(
      decoration: BoxDecoration(color: Colors.white.withValues(alpha: .55), border: const Border(bottom: BorderSide(color: Color(0xCCFFFFFF)))),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        SizedBox(
          height: 44,
          child: Row(children: [
            const SizedBox(width: 8),
            btn(Icons.arrow_back, 'Back', canBack ? onBack : null),
            btn(Icons.arrow_forward, 'Forward', canForward ? onForward : null),
            btn(Icons.refresh, 'Reload', onReload),
            const SizedBox(width: 6),
            InkWell(onTap: onHome, borderRadius: BorderRadius.circular(8), child: const Padding(padding: EdgeInsets.all(4), child: CoreOpsMark(size: 24))),
            const SizedBox(width: 10),
            Expanded(child: Text(title, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: c.inkStrong))),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
              decoration: BoxDecoration(color: Colors.white.withValues(alpha: .75), borderRadius: BorderRadius.circular(999), border: Border.all(color: const Color(0xE6FFFFFF))),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Container(width: 7, height: 7, decoration: BoxDecoration(shape: BoxShape.circle, color: offline ? c.error : c.success)),
                const SizedBox(width: 6),
                Text(offline ? 'Offline · $host' : host, style: TextStyle(fontSize: 12, color: c.ink2)),
              ]),
            ),
            PopupMenuButton<String>(
              tooltip: 'More',
              icon: Icon(Icons.more_horiz, size: 20, color: c.inkBody),
              onSelected: (v) {
                switch (v) {
                  case 'in': onZoom(0.1);
                  case 'out': onZoom(-0.1);
                  case 'reset': onZoom(0);
                  case 'browser': onOpenInBrowser();
                  case 'server': onChangeServer();
                }
              },
              itemBuilder: (_) => [
                PopupMenuItem(value: 'in', child: Text('Zoom in  (${(zoom * 100).round()}%)')),
                const PopupMenuItem(value: 'out', child: Text('Zoom out')),
                const PopupMenuItem(value: 'reset', child: Text('Actual size')),
                const PopupMenuDivider(),
                const PopupMenuItem(value: 'browser', child: Text('Open this page in your browser')),
                const PopupMenuItem(value: 'server', child: Text('Change server…')),
              ],
            ),
            const SizedBox(width: 6),
          ]),
        ),
        SizedBox(height: 2, child: progress > 0 && progress < 1 ? LinearProgressIndicator(value: progress, color: c.primary, backgroundColor: Colors.transparent) : null),
      ]),
    );
  }
}

class _Offline extends StatelessWidget {
  final String server;
  final VoidCallback onRetry, onChangeServer;
  const _Offline({required this.server, required this.onRetry, required this.onChangeServer});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Positioned.fill(
      child: ColoredBox(
        color: c.page,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              const LogoLoader(size: 64),
              const SizedBox(height: 20),
              Text('Can’t reach CoreOps', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w600, color: c.inkStrong)),
              const SizedBox(height: 8),
              Text('$server isn’t answering. CoreOps reconnects by itself as soon as it’s back.', textAlign: TextAlign.center, style: TextStyle(color: c.ink2)),
              const SizedBox(height: 20),
              Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                OutlinedButton(onPressed: onChangeServer, child: const Text('Change server')),
                const SizedBox(width: 10),
                FilledButton(onPressed: onRetry, child: const Text('Try again')),
              ]),
            ]),
          ),
        ),
      ),
    );
  }
}
