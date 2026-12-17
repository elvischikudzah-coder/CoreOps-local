// The main window: a slim toolbar and the Vantora web app in the system browser engine.
import 'dart:async';
import 'dart:collection';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:path_provider/path_provider.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:flutter_bloc/flutter_bloc.dart';

import 'package:vantora_desktop/core/ui/logo.dart';
import 'package:vantora_desktop/core/ui/theme.dart';
import 'package:vantora_desktop/features/notifications/data/notify.dart';
import 'package:vantora_desktop/features/shell/bloc/shell_cubit.dart';
import 'package:vantora_desktop/features/shell/data/page_scripts.dart';
import 'package:vantora_desktop/features/shell/data/receipt_reader.dart';

class Shell extends StatelessWidget {
  final String server;
  final VoidCallback onChangeServer;
  const Shell({super.key, required this.server, required this.onChangeServer});
  @override
  Widget build(BuildContext context) => BlocProvider(create: (_) => ShellCubit(server), child: _ShellView(server: server, onChangeServer: onChangeServer));
}

class _ShellView extends StatefulWidget {
  final String server;
  final VoidCallback onChangeServer;
  const _ShellView({required this.server, required this.onChangeServer});
  @override
  State<_ShellView> createState() => _ShellState();
}

/// Holds the web view controller; everything on screen comes from ShellCubit.
class _ShellState extends State<_ShellView> {
  InAppWebViewController? web;
  Timer? _poll;
  ShellCubit get cubit => context.read<ShellCubit>();
  double get zoom => cubit.state.zoom;

  Uri get _origin => Uri.parse(widget.server);
  bool _sameOrigin(Uri? u) => u != null && u.scheme == _origin.scheme && u.host == _origin.host && u.port == _origin.port;

  /// WebView2 settings for a server on a LAN address (plain http): the browser engine is told to
  /// treat it as secure, so the app's offline worker (which browsers only allow on secure
  /// addresses) runs and Vantora keeps working when the server can't be reached. Each such server
  /// gets its own browser profile folder. localhost is secure already and keeps the default profile.
  WebViewEnvironment? _env;
  bool _envReady = false;
  /// The page's look, reported by the page: its background colour, dark or light, and style.
  Color? _pageColor;
  bool? _pageDark;
  String _pageStyle = 'glass';

  static Color? _cssColor(String? s) {
    final m = RegExp(r'rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?').firstMatch(s ?? '');
    if (m == null) return null;
    final a = m[4] == null ? 1.0 : double.parse(m[4]!);
    if (a < .05) return null; // transparent: keep the app's own colours
    return Color.fromARGB(255, double.parse(m[1]!).round(), double.parse(m[2]!).round(), double.parse(m[3]!).round());
  }
  bool get _needsEnv => Platform.isWindows && _origin.scheme == 'http' && !const {'localhost', '127.0.0.1', '::1'}.contains(_origin.host);

  Future<void> _makeEnv() async {
    if (_needsEnv) {
      try {
        final base = (await getApplicationSupportDirectory()).path;
        final origin = '${_origin.scheme}://${_origin.host}${_origin.hasPort ? ':${_origin.port}' : ''}';
        _env = await WebViewEnvironment.create(settings: WebViewEnvironmentSettings(
          userDataFolder: '$base${Platform.pathSeparator}webview-${_origin.host.replaceAll(RegExp(r'[^A-Za-z0-9]'), '_')}-${_origin.port}',
          additionalBrowserArguments: '--unsafely-treat-insecure-origin-as-secure=$origin',
        ));
      } catch (_) {/* default engine settings: works online, just not offline */}
    }
    if (mounted) setState(() => _envReady = true);
  }

  @override
  void initState() {
    super.initState();
    _makeEnv();
    DesktopNotifications.onOpen = (link) {
      if (link != null && link.startsWith('/')) web?.loadUrl(urlRequest: URLRequest(url: WebUri('${widget.server}$link')));
    };
    // Notifications are switched off (no Windows pop-ups); only the Wi-Fi check runs.
    _poll = Timer.periodic(const Duration(seconds: 60), (_) => _checkWifi());
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  // ---------------------------------------------------------------- company Wi-Fi

  /// The Wi-Fi name (SSID) this PC is on, handed to the page: on a company network the server
  /// does what the admin chose (e.g. request today's lunch). Only the name is read.
  Future<void> _checkWifi() async {
    if (!Platform.isWindows || web == null) return;
    try {
      final r = await Process.run('netsh', ['wlan', 'show', 'interfaces'], runInShell: false).timeout(const Duration(seconds: 5));
      final line = '${r.stdout}'.split('\n').map((l) => l.trim()).firstWhere((l) => l.startsWith('SSID') && !l.startsWith('BSSID'), orElse: () => '');
      final i = line.indexOf(':');
      if (i < 0) return;
      final ssid = line.substring(i + 1).trim();
      if (ssid.isEmpty) return;
      await web?.evaluateJavascript(source: 'window.__coWifi && window.__coWifi(${jsonEncode(ssid)})');
    } catch (_) {/* no Wi-Fi adapter, or netsh unavailable */}
  }

  // ---------------------------------------------------------------- navigation & zoom

  Future<void> _refreshNav() async {
    final b = await web?.canGoBack() ?? false, f = await web?.canGoForward() ?? false;
    if (mounted) cubit.nav(b, f);
  }

  // Touchpad pan → page scroll. Deltas are summed and sent once per frame; natural direction
  // (fingers move the content), as in a browser.
  Offset _panPending = Offset.zero;
  Offset? _panLast;
  Offset _panAt = Offset.zero;
  bool _panQueued = false;
  void _pan(Offset total, Offset at) {
    final step = total - (_panLast ?? Offset.zero);
    _panLast = total;
    _panPending += step;
    _panAt = at;
    if (_panQueued) return;
    _panQueued = true;
    SchedulerBinding.instance.scheduleFrameCallback((_) {
      _panQueued = false;
      final d = _panPending;
      _panPending = Offset.zero;
      if (d == Offset.zero) return;
      web?.evaluateJavascript(source: 'window.__coScroll && window.__coScroll(${-d.dx}, ${-d.dy}, ${_panAt.dx}, ${_panAt.dy})');
    });
    SchedulerBinding.instance.scheduleFrame();
  }

  Future<void> _applyZoom() async => web?.evaluateJavascript(source: "document.documentElement.style.zoom = '$zoom'");

  Future<void> _setZoom(double z) async {
    await cubit.setZoom(z);
    await _applyZoom();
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

  // ---------------------------------------------------------------- downloads

  Future<void> _download(Uri url, String? suggested) async {
    _toast('Downloading…');
    try {
      final res = await web?.callAsyncJavaScript(functionBody: fetchAsData, arguments: {'url': url.toString()});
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
    final c = _pageDark == null ? C.of(context) : (_pageDark! ? C.dark : C.light);
    final shell = Scaffold(
      body: BlocListener<ShellCubit, ShellState>(
        listenWhen: (a, b) => b.reconnects != a.reconnects,
        listener: (_, _) => web?.reload(),
        child: Column(children: [
        BlocBuilder<ShellCubit, ShellState>(builder: (context, st) => _Toolbar(
          c: c, pageColor: _pageColor, neumorphic: _pageStyle == 'neumorphic',
          title: st.title, host: _origin.host + (_origin.hasPort ? ':${_origin.port}' : ''), offline: st.offline || st.serverDown, progress: st.progress, zoom: st.zoom,
          canBack: st.canBack, canForward: st.canForward,
          onBack: () => web?.goBack(), onForward: () => web?.goForward(), onReload: () => web?.reload(),
          onHome: () => web?.loadUrl(urlRequest: URLRequest(url: WebUri('${widget.server}/'))),
          onZoom: (d) => d == 0 ? _setZoom(1.0) : _setZoom(zoom + d),
          onOpenInBrowser: () async { final u = await web?.getUrl(); if (u != null) launchUrl(u, mode: LaunchMode.externalApplication); },
          onChangeServer: widget.onChangeServer,
        )),
        Expanded(
          child: Stack(children: [
            // Two-finger touchpad scrolling: Windows delivers it as a pan gesture, which the web
            // view doesn't turn into scrolling; pass it to the page (one update per frame).
            Listener(
              onPointerPanZoomStart: (_) => _panLast = null,
              onPointerPanZoomUpdate: (e) => _pan(e.pan, e.localPosition),
              onPointerPanZoomEnd: (_) => _panLast = null,
              child: !_envReady ? const SizedBox.expand() : InAppWebView(
              webViewEnvironment: _env,
              initialUrlRequest: URLRequest(url: WebUri('${widget.server}/')),
              initialUserScripts: UnmodifiableListView([UserScript(source: pageScript, injectionTime: UserScriptInjectionTime.AT_DOCUMENT_START)]),
              initialSettings: InAppWebViewSettings(
                useShouldOverrideUrlLoading: true,
                useOnDownloadStart: true,
                javaScriptCanOpenWindowsAutomatically: true,
                supportMultipleWindows: true,
                applicationNameForUserAgent: 'VantoraDesktop/1.0',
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
                // The page says when Vantora stops or starts answering (it keeps working from what it saved).
                ctl.addJavaScriptHandler(handlerName: 'desktopLook', callback: (args) {
                  if (!mounted) return null;
                  setState(() {
                    _pageColor = _cssColor(args.isNotEmpty ? '${args[0]}' : null);
                    _pageDark = args.length > 1 ? args[1] == true : null;
                    _pageStyle = args.length > 2 ? '${args[2]}' : 'glass';
                  });
                  return null;
                });
                ctl.addJavaScriptHandler(handlerName: 'desktopNet', callback: (args) { cubit.serverReachable(args.isNotEmpty && args.first == true); return null; });
                // Receipt photos are read on this PC (Windows' own text reader), like the phone reads its own.
                ctl.addJavaScriptHandler(handlerName: 'readReceipt', callback: (args) => ReceiptReader.read(args.isEmpty ? null : args.first));
              },
              onProgressChanged: (_, p) => cubit.progress(p / 100),
              onTitleChanged: (_, t) { if (t != null) cubit.title(t); },
              onLoadStop: (_, _) { cubit.pageLoaded(); _applyZoom(); _refreshNav(); Future.delayed(const Duration(seconds: 4), _checkWifi); },
              onUpdateVisitedHistory: (_, _, _) => _refreshNav(),
              onReceivedError: (_, req, err) { if (req.isForMainFrame ?? true) cubit.wentOffline(); },
              shouldOverrideUrlLoading: (_, nav) async {
                final u = nav.request.url;
                if (u == null || _sameOrigin(u) || u.scheme == 'about' || u.scheme == 'blob' || u.scheme == 'data') return NavigationActionPolicy.ALLOW;
                // Anything else (other sites, mailto:, tel:) opens in the system's own app.
                await launchUrl(u, mode: LaunchMode.externalApplication);
                return NavigationActionPolicy.CANCEL;
              },
              onCreateWindow: (_, a) => _popup(a),
              onDownloadStartRequest: (_, r) => _download(r.url, r.suggestedFilename),
              // Location (map "Locate me", navigation), camera (receipt photos) and microphone: Vantora pages only.
              onPermissionRequest: (_, req) async => PermissionResponse(
                resources: req.resources,
                action: _sameOrigin(req.origin) ? PermissionResponseAction.GRANT : PermissionResponseAction.DENY,
              ),
            )),
            BlocBuilder<ShellCubit, ShellState>(builder: (context, st) {
              if (st.offline) return _Offline(server: widget.server, onRetry: cubit.tryReconnect, onChangeServer: widget.onChangeServer);
              // Loading screen (spinning diamond) until the first page is ready.
              if (!st.loaded) return Positioned.fill(child: ColoredBox(color: c.page, child: const Center(child: LogoLoader(size: 64, label: 'Opening Vantora'))));
              return const SizedBox.shrink();
            }),
          ]),
        ),
      ]),
      ),
      // The window behind the page: the page's own colour, so no black edges show.
      backgroundColor: _pageColor ?? c.page,
    );
    if (!Platform.isMacOS) return shell;
    // macOS: the app's own menu bar.
    return PlatformMenuBar(menus: [
      PlatformMenu(label: 'Vantora', menus: [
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
  final C c;
  final Color? pageColor;
  final bool neumorphic;
  final String title, host;
  final bool offline, canBack, canForward;
  final double progress, zoom;
  final VoidCallback onBack, onForward, onReload, onHome, onOpenInBrowser, onChangeServer;
  final void Function(double delta) onZoom;
  const _Toolbar({required this.c, this.pageColor, this.neumorphic = false, required this.title, required this.host, required this.offline, required this.canBack, required this.canForward, required this.progress, required this.zoom,
      required this.onBack, required this.onForward, required this.onReload, required this.onHome, required this.onOpenInBrowser, required this.onChangeServer, required this.onZoom});

  @override
  Widget build(BuildContext context) {
    final dark = c == C.dark;
    // Neumorphic: the bar is moulded from the page colour; soft light and dark shadows, no lines.
    final base = pageColor;
    final lo = dark ? const Color(0xB3080C14) : const Color(0x99A3B1C6);
    final hi = dark ? const Color(0x733C4C68) : const Color(0xE6FFFFFF);
    final barColor = base ?? (dark ? Colors.black.withValues(alpha: .55) : Colors.white.withValues(alpha: .55));
    final pill = neumorphic && base != null
        ? BoxDecoration(color: base, borderRadius: BorderRadius.circular(999), boxShadow: [BoxShadow(color: lo, offset: const Offset(3, 3), blurRadius: 7), BoxShadow(color: hi, offset: const Offset(-3, -3), blurRadius: 7)])
        : BoxDecoration(color: (dark ? Colors.white : Colors.white).withValues(alpha: dark ? .08 : .75), borderRadius: BorderRadius.circular(999), border: Border.all(color: dark ? const Color(0x22FFFFFF) : const Color(0xE6FFFFFF)));
    Widget btn(IconData i, String tip, VoidCallback? f) => IconButton(icon: Icon(i, size: 18), tooltip: tip, onPressed: f, color: c.inkBody, disabledColor: c.ink3, visualDensity: VisualDensity.compact);
    return Container(
      decoration: BoxDecoration(
        color: barColor,
        border: neumorphic && base != null ? null : Border(bottom: BorderSide(color: dark ? const Color(0x22FFFFFF) : const Color(0xCCFFFFFF))),
      ),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        SizedBox(
          height: 44,
          child: Row(children: [
            const SizedBox(width: 8),
            btn(Icons.arrow_back, 'Back', canBack ? onBack : null),
            btn(Icons.arrow_forward, 'Forward', canForward ? onForward : null),
            btn(Icons.refresh, 'Reload', onReload),
            const SizedBox(width: 6),
            InkWell(onTap: onHome, borderRadius: BorderRadius.circular(8), child: const Padding(padding: EdgeInsets.all(4), child: VantoraMark(size: 24))),
            const SizedBox(width: 10),
            Expanded(child: Text(title, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: c.inkStrong))),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
              decoration: pill,
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Container(width: 7, height: 7, decoration: BoxDecoration(shape: BoxShape.circle, color: offline ? c.error : c.success)),
                const SizedBox(width: 6),
                Text(offline ? 'Offline · $host · working from this PC' : host, style: TextStyle(fontSize: 12, color: c.ink2)),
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
              Text('Can’t reach Vantora', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w600, color: c.inkStrong)),
              const SizedBox(height: 8),
              Text('$server isn’t answering. Vantora reconnects by itself as soon as it’s back.', textAlign: TextAlign.center, style: TextStyle(color: c.ink2)),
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
