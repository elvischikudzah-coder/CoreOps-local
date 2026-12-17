// Building blocks of the glass design: backdrop, frosted cards, round icon buttons, headers,
// list rows, amounts and status pills. Every screen is made from these.
import 'dart:ui';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'package:vantora/core/ui/theme.dart';
import 'package:vantora/features/appearance/bloc/appearance_cubit.dart';

/// One spacing scale for every screen, so edges line up: page gutters, card insets, gaps.
abstract final class Space {
  /// Left/right edge of every page (headers, cards, section titles all start here).
  static const double page = 20;
  /// Inside a card.
  static const double card = 16;
  /// Between cards / items in a grid.
  static const double gap = 12;
  /// Above a section title.
  static const double section = 24;
  /// Room under the floating tab bar.
  static const double bottom = 120;
}

/// Padding for a card that holds a list of rows.
const kListCard = EdgeInsets.symmetric(horizontal: Space.card, vertical: 6);

/// A screen opened on its own (from the + list or the module list): tabs are built to sit inside
/// Home's page, so they get a page (Material) of their own here — otherwise text has no style.
Widget asPage(Widget w) => Scaffold(backgroundColor: Colors.transparent, body: w);

/// A page transition whose page paints the backdrop itself. Screens are transparent (they sit
/// on the app's gradient), so without this the page underneath shows through a new one.
class BackedTransitions extends PageTransitionsBuilder {
  final PageTransitionsBuilder inner;
  const BackedTransitions(this.inner);
  @override
  Widget buildTransitions<T>(PageRoute<T> route, BuildContext context, Animation<double> animation, Animation<double> secondaryAnimation, Widget child) =>
      inner.buildTransitions(route, context, animation, secondaryAnimation, route.opaque ? Backdrop(child: child) : child);
}

/// The gradient behind every screen (set once in MaterialApp.builder).
class Backdrop extends StatelessWidget {
  final Widget child;
  const Backdrop({super.key, required this.child});
  @override
  Widget build(BuildContext context) => DecoratedBox(decoration: BoxDecoration(gradient: C.of(context).isDark ? kBackdropDark : kBackdrop), child: child);
}

/// The surface of a card in each style (Settings → Appearance). `glass` is 0–100.
BoxDecoration surfaceDecoration(UiStyle style, double radius, double glass, [C c = C.light]) {
  final r = BorderRadius.circular(radius);
  final d = c.isDark;
  return switch (style) {
    UiStyle.glass => BoxDecoration(borderRadius: r, color: c.glass.withValues(alpha: (.97 - glass * .0065).clamp(.3, .97)),
        border: Border.all(color: d ? c.edge : c.edge), boxShadow: [BoxShadow(color: d ? const Color(0x40000000) : const Color(0x14000000), blurRadius: 24, offset: const Offset(0, 8))]),
    UiStyle.flat => BoxDecoration(borderRadius: r, color: c.sheet, border: Border.all(color: d ? c.edge : const Color(0xFFD5DBE5))),
    UiStyle.neumorphic => BoxDecoration(borderRadius: r, color: d ? const Color(0xFF1B2436) : const Color(0xFFE4E9F1), boxShadow: d
        ? const [BoxShadow(color: Color(0xCC0A0F1A), blurRadius: 16, offset: Offset(7, 7)), BoxShadow(color: Color(0x332A3A58), blurRadius: 16, offset: Offset(-7, -7))]
        : const [BoxShadow(color: Color(0x99A3B1C6), blurRadius: 16, offset: Offset(7, 7)), BoxShadow(color: Color(0xE6FFFFFF), blurRadius: 16, offset: Offset(-7, -7))]),
    UiStyle.material => BoxDecoration(borderRadius: r, color: c.sheet, boxShadow: const [
        BoxShadow(color: Color(0x1F141E32), blurRadius: 3, offset: Offset(0, 1)),
        BoxShadow(color: Color(0x14141E32), blurRadius: 12, offset: Offset(0, 4)),
      ]),
    UiStyle.skeuomorphic => BoxDecoration(borderRadius: r,
        gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: d ? [const Color(0xFF243049), c.sheet] : [Colors.white, const Color(0xFFEFEAE0)]),
        border: Border.all(color: const Color(0x4D786850)), boxShadow: const [
          BoxShadow(color: Color(0x1F786850), offset: Offset(0, 2)),
          BoxShadow(color: Color(0x40403420), blurRadius: 20, offset: Offset(0, 10), spreadRadius: -10),
        ]),
  };
}

/// A card. In the Glass style it's frosted (blurred, translucent, bright edge); the other styles
/// change its surface, and switching animates between them.
class Glass extends StatelessWidget {
  final Widget child;
  final EdgeInsetsGeometry padding;
  final double radius;
  final VoidCallback? onTap;
  /// Fixed opacity (overrides the transparency setting) — for cards that must stay readable.
  final double? opacity;
  const Glass({super.key, required this.child, this.padding = const EdgeInsets.all(Space.card), this.radius = 24, this.onTap, this.opacity});
  @override
  Widget build(BuildContext context) {
    final look = context.watch<AppearanceCubit?>()?.state ?? const AppearanceState();
    final r = BorderRadius.circular(radius);
    final glass = opacity != null ? (.97 - opacity!) / .0065 : look.glass;
    final content = Material(
      type: MaterialType.transparency,
      child: InkWell(onTap: onTap, borderRadius: r, child: Padding(padding: padding, child: child)),
    );
    final card = AnimatedContainer(
      duration: const Duration(milliseconds: 320),
      curve: Curves.easeOutCubic,
      decoration: surfaceDecoration(look.style, radius, glass, C.of(context)),
      child: content,
    );
    if (look.style != UiStyle.glass) return card;
    return ClipRRect(
      borderRadius: r,
      child: BackdropFilter(filter: ImageFilter.blur(sigmaX: look.blur, sigmaY: look.blur), child: card),
    );
  }
}

/// Round frosted icon button (back, bell, "+"), with an optional red dot.
class RoundButton extends StatelessWidget {
  final IconData icon;
  final VoidCallback? onTap;
  final bool dot;
  final double size;
  final String? tooltip;
  final bool filled;
  const RoundButton({super.key, required this.icon, this.onTap, this.dot = false, this.size = 46, this.tooltip, this.filled = false});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final btn = Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: filled ? c.primary : c.glass.withValues(alpha: .7),
        border: Border.all(color: filled ? c.primary : c.edge),
        boxShadow: filled ? const [BoxShadow(color: Color(0x33000000), blurRadius: 16, offset: Offset(0, 6))] : const [BoxShadow(color: Color(0x10000000), blurRadius: 12, offset: Offset(0, 4))],
      ),
      child: Material(
        type: MaterialType.transparency,
        child: InkWell(customBorder: const CircleBorder(), onTap: onTap, child: Stack(alignment: Alignment.center, children: [
          Icon(icon, size: size * .44, color: filled ? c.onPrimary : c.inkStrong),
          if (dot) Positioned(top: size * .2, right: size * .22, child: Container(width: 9, height: 9, decoration: BoxDecoration(color: c.error, shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 1.5)))),
        ])),
      ),
    );
    return tooltip == null ? btn : Tooltip(message: tooltip!, child: btn);
  }
}

/// Screen header: round back button, light centred title, optional trailing button.
class GlassHeader extends StatelessWidget {
  final String title;
  final Widget? trailing;
  final bool back;
  const GlassHeader({super.key, required this.title, this.trailing, this.back = true});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(Space.page, 8, Space.page, 14),
      child: Row(children: [
        if (back && Navigator.canPop(context)) RoundButton(icon: Icons.chevron_left, onTap: () => Navigator.pop(context), tooltip: 'Back') else const SizedBox(width: 46),
        Expanded(child: Text(title, textAlign: TextAlign.center, maxLines: 1, overflow: TextOverflow.ellipsis,
            style: TextStyle(fontSize: 26, fontWeight: FontWeight.w300, color: c.inkStrong, letterSpacing: -.3))),
        trailing ?? const SizedBox(width: 46),
      ]),
    );
  }
}

/// A full screen in the design: header + scrolling body on the backdrop.
class GlassPage extends StatelessWidget {
  final String title;
  final List<Widget> children;
  final Widget? trailing;
  final Future<void> Function()? onRefresh;
  final Widget? bottom;
  final EdgeInsets padding;
  const GlassPage({super.key, required this.title, required this.children, this.trailing, this.onRefresh, this.bottom,
      this.padding = const EdgeInsets.fromLTRB(Space.page, 0, Space.page, Space.bottom)});
  @override
  Widget build(BuildContext context) {
    final list = ListView(padding: padding, children: children);
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: SafeArea(
        bottom: false,
        child: Column(children: [
          GlassHeader(title: title, trailing: trailing),
          Expanded(child: onRefresh == null ? list : RefreshIndicator(onRefresh: onRefresh!, child: list)),
        ]),
      ),
      bottomNavigationBar: bottom,
    );
  }
}

/// "Recent transactions" style section heading with an optional "See all".
class SectionTitle extends StatelessWidget {
  final String title;
  final String? action;
  final VoidCallback? onAction;
  const SectionTitle(this.title, {super.key, this.action, this.onAction});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(0, Space.section, 0, 10),
      child: Row(children: [
        Expanded(child: Text(title, style: TextStyle(fontSize: 15, fontWeight: FontWeight.w500, color: c.inkStrong))),
        if (action != null) GestureDetector(onTap: onAction, child: Text(action!, style: TextStyle(fontSize: 13, color: c.ink2))),
      ]),
    );
  }
}

/// Round quick action: frosted circle with an icon and a label under it.
class QuickAction extends StatelessWidget {
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  const QuickAction({super.key, required this.icon, required this.label, required this.onTap});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return SizedBox(
      width: 78,
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        RoundButton(icon: icon, onTap: onTap, size: 58),
        const SizedBox(height: 8),
        Text(label, textAlign: TextAlign.center, maxLines: 2, style: TextStyle(fontSize: 12.5, color: c.inkBody, height: 1.2)),
      ]),
    );
  }
}

/// Quick actions in equal columns that line up with the cards' edges (4 per row on phones).
class QuickGrid extends StatelessWidget {
  final List<QuickAction> actions;
  const QuickGrid({super.key, required this.actions});
  @override
  Widget build(BuildContext context) => LayoutBuilder(builder: (context, box) {
        final cols = box.maxWidth >= 520 ? 6 : 4;
        final w = (box.maxWidth - (cols - 1) * 4) / cols;
        return Wrap(spacing: 4, runSpacing: 14, children: [for (final a in actions) SizedBox(width: w, child: a)]);
      });
}

/// List row inside a glass card: leading avatar/icon, title + subtitle, trailing value.
class GlassRow extends StatelessWidget {
  final Widget leading;
  final String title;
  final String? subtitle;
  final Widget? trailing;
  final VoidCallback? onTap;
  const GlassRow({super.key, required this.leading, required this.title, this.subtitle, this.trailing, this.onTap});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 10),
        child: Row(children: [
          leading,
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 15, color: c.inkStrong, fontWeight: FontWeight.w500)),
            if (subtitle != null && subtitle!.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 2), child: Text(subtitle!, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12.5, color: c.ink2))),
          ])),
          if (trailing != null) ...[const SizedBox(width: 10), trailing!],
        ]),
      ),
    );
  }
}

/// Frosted circle with an icon (list leading).
class IconBubble extends StatelessWidget {
  final IconData icon;
  final double size;
  final Color? color;
  const IconBubble(this.icon, {super.key, this.size = 44, this.color});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Container(
      width: size, height: size,
      decoration: BoxDecoration(shape: BoxShape.circle, color: c.glass.withValues(alpha: .75), border: Border.all(color: c.edge)),
      child: Icon(icon, size: size * .45, color: color ?? c.primary),
    );
  }
}

/// Initials avatar in the app's navy.
class Initials extends StatelessWidget {
  final String name;
  final double size;
  const Initials(this.name, {super.key, this.size = 44});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final parts = name.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
    final t = parts.isEmpty ? '?' : parts.take(2).map((p) => p[0].toUpperCase()).join();
    return Container(
      width: size, height: size, alignment: Alignment.center,
      decoration: BoxDecoration(shape: BoxShape.circle, color: c.primary, border: Border.all(color: c.onPrimary, width: 2)),
      child: Text(t, style: TextStyle(color: c.onPrimary, fontWeight: FontWeight.w600, fontSize: size * .36)),
    );
  }
}

/// Small pill (status, "No transfer fee", "Instant").
class Pill extends StatelessWidget {
  final String text;
  final Color? color;
  final IconData? icon;
  const Pill(this.text, {super.key, this.color, this.icon});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final col = color ?? c.ink2;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(color: c.glass.withValues(alpha: .7), borderRadius: BorderRadius.circular(999), border: Border.all(color: c.edge)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        if (icon != null) ...[Icon(icon, size: 13, color: col), const SizedBox(width: 4)],
        Text(text, style: TextStyle(fontSize: 11.5, color: col, fontWeight: FontWeight.w500)),
      ]),
    );
  }
}

/// Status pill coloured by meaning (approved → green, pending → amber, rejected → red).
Pill statusPill(BuildContext context, String? status) {
  final c = C.of(context);
  final s = (status ?? '').toLowerCase();
  final col = s.contains('reject') || s.contains('fail') || s.contains('cancel') || s.contains('lost')
      ? c.error
      : s.contains('pend') || s.contains('await') || s.contains('submit') || s.contains('draft') || s.contains('review') || s.contains('order')
          ? c.warning
          : s.contains('approv') || s.contains('paid') || s.contains('fulfil') || s.contains('linked') || s.contains('served') || s.contains('active')
              ? c.success
              : c.ink2;
  return Pill(status ?? '—', color: col);
}

/// "$56,751.23": large light number with the cents dimmed.
class Amount extends StatelessWidget {
  final double value;
  final String currency;
  final double size;
  final bool hidden;
  const Amount(this.value, {super.key, this.currency = 'USD', this.size = 38, this.hidden = false});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final whole = value.truncate().abs().toString().replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+$)'), (m) => '${m[1]},');
    final cents = ((value.abs() * 100).round() % 100).toString().padLeft(2, '0');
    final sym = currency == 'USD' ? r'$' : '$currency ';
    return Text.rich(TextSpan(children: [
      TextSpan(text: hidden ? '$sym••••' : '${value < 0 ? '-' : ''}$sym$whole', style: TextStyle(fontSize: size, fontWeight: FontWeight.w400, color: c.inkStrong, letterSpacing: -.5)),
      if (!hidden) TextSpan(text: '.$cents', style: TextStyle(fontSize: size * .8, fontWeight: FontWeight.w400, color: c.inkStrong.withValues(alpha: .55))),
    ]));
  }
}

String money(num? v, [String? currency]) {
  final n = (v ?? 0).toDouble();
  final s = n.abs().toStringAsFixed(2).replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+\.)'), (m) => '${m[1]},');
  final cur = currency ?? 'USD';
  return '${n < 0 ? '-' : ''}${cur == 'USD' ? r'$' : '$cur '}$s';
}

String niceDate(String? iso) {
  if (iso == null || iso.isEmpty) return '—';
  final d = DateTime.tryParse(iso)?.toLocal();
  if (d == null) return iso;
  final now = DateTime.now();
  final t = '${d.hour}:${d.minute.toString().padLeft(2, '0')} ${d.hour < 12 ? 'AM' : 'PM'}'.replaceFirst(RegExp(r'^(\d+)'), '${d.hour % 12 == 0 ? 12 : d.hour % 12}');
  final days = DateTime(now.year, now.month, now.day).difference(DateTime(d.year, d.month, d.day)).inDays;
  if (iso.length <= 10) {
    const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return '${d.day} ${m[d.month - 1]} ${d.year}';
  }
  if (days == 0) return 'Today, $t';
  if (days == 1) return 'Yesterday, $t';
  const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return '${d.day} ${m[d.month - 1]}, $t';
}

/// Empty / error placeholder inside a glass card.
class EmptyNote extends StatelessWidget {
  final IconData icon;
  final String text;
  const EmptyNote(this.text, {super.key, this.icon = Icons.inbox_outlined});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Glass(child: Column(children: [
      const SizedBox(height: 8),
      Icon(icon, size: 34, color: c.ink3),
      const SizedBox(height: 10),
      Text(text, textAlign: TextAlign.center, style: TextStyle(color: c.ink2)),
      const SizedBox(height: 8),
    ]));
  }
}

enum ToastTone { info, success, warning, error }

/// What a message is about, from its words (most callers just pass the text).
ToastTone toneOf(String msg) {
  final s = msg.toLowerCase();
  if (s.contains('offline') || s.contains('saved on this') || s.contains('waiting') || s.contains('when vantora can be reached')) return ToastTone.warning;
  if (RegExp(r"could not|couldn.t|can.t|cannot|failed|error|not available|refused|aren.t|isn.t|must |denied|too large|invalid|wrong").hasMatch(s)) return ToastTone.error;
  if (RegExp(r'saved|added|submitted|approved|sent|done|cancelled|rejected|updated|deleted|removed|copied|enrolled').hasMatch(s)) return ToastTone.success;
  return ToastTone.info;
}

/// A snackbar in the glass design: a frosted card tinted with its colour, a stripe on the left
/// and the icon on a gradient tile. Errors stay a little longer; tap to dismiss.
void toast(BuildContext context, String msg, {ToastTone? tone, String? title}) {
  final t = tone ?? toneOf(msg);
  final messenger = ScaffoldMessenger.of(context);
  messenger
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(
      behavior: SnackBarBehavior.floating,
      backgroundColor: Colors.transparent,
      elevation: 0,
      padding: EdgeInsets.zero,
      margin: const EdgeInsets.fromLTRB(Space.page, 0, Space.page, 18),
      duration: Duration(seconds: t == ToastTone.error ? 6 : 4),
      content: GestureDetector(onTap: messenger.hideCurrentSnackBar, child: ToastCard(message: msg, tone: t, title: title)),
    ));
}

class ToastCard extends StatelessWidget {
  final String message;
  final String? title;
  final ToastTone tone;
  const ToastCard({super.key, required this.message, required this.tone, this.title});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final (Color col, IconData icon, String? heading) = switch (tone) {
      ToastTone.success => (c.success, Icons.check_rounded, null),
      ToastTone.warning => (c.warning, Icons.schedule_rounded, null),
      ToastTone.error => (c.error, Icons.close_rounded, null),
      ToastTone.info => (c.primary, Icons.info_outline_rounded, null),
    };
    final head = title ?? heading;
    final r = BorderRadius.circular(18);
    return ClipRRect(
      borderRadius: r,
      child: BackdropFilter(
        filter: ImageFilter.blur(sigmaX: 16, sigmaY: 16),
        child: Container(
          decoration: BoxDecoration(
            borderRadius: r,
            gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, stops: const [0, .5],
                colors: [Color.alphaBlend(col.withValues(alpha: .14), c.glass.withValues(alpha: .95)), c.glass.withValues(alpha: .95)]),
            border: Border.all(color: col.withValues(alpha: .22)),
            boxShadow: [BoxShadow(color: col.withValues(alpha: .28), blurRadius: 28, offset: const Offset(0, 12), spreadRadius: -12),
              const BoxShadow(color: Color(0x26000000), blurRadius: 14, offset: Offset(0, 6), spreadRadius: -8)],
          ),
          child: IntrinsicHeight(child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Container(width: 4, decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [col, col.withValues(alpha: .5)]))),
            Expanded(child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 12, 14, 12),
              child: Row(children: [
                Container(
                  width: 34, height: 34,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(11),
                    gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [col, col.withValues(alpha: .72)]),
                    boxShadow: [BoxShadow(color: col.withValues(alpha: .45), blurRadius: 12, offset: const Offset(0, 5), spreadRadius: -5)],
                  ),
                  child: Icon(icon, color: C.of(context).onStatus, size: 19),
                ),
                const SizedBox(width: 12),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                  if (head != null) Text(head, style: TextStyle(color: c.inkStrong, fontSize: 14, fontWeight: FontWeight.w600)),
                  Text(message, style: TextStyle(color: head != null ? c.ink2 : c.inkStrong, fontSize: 13.5, height: 1.3)),
                ])),
              ]),
            )),
          ])),
        ),
      ),
    );
  }
}



// ------------------------------------------------------------------ error / success states

enum FieldState { error, success }

/// A field's look for a state: red borders (error) or green (success), like the web.
InputDecoration withState(BuildContext context, InputDecoration d, FieldState? s) {
  if (s == null) return d;
  final c = C.of(context);
  final col = s == FieldState.error ? c.error : c.success;
  final b = OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: BorderSide(color: col, width: 1.6));
  return d.copyWith(enabledBorder: b, focusedBorder: b.copyWith(borderSide: BorderSide(color: col, width: 2)), prefixIconColor: col);
}

/// The banner at the top of a form: what went wrong (red) or that it worked (green).
class StateBanner extends StatelessWidget {
  final FieldState state;
  final String title;
  final String? message;
  const StateBanner({super.key, required this.state, required this.title, this.message});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final col = state == FieldState.error ? c.error : c.success;
    return Semantics(
      liveRegion: true,
      child: Container(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
        decoration: BoxDecoration(
          color: Color.alphaBlend(col.withValues(alpha: .1), c.sheet),
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: col.withValues(alpha: .55), width: 1.4),
        ),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Container(
            width: 30, height: 30,
            decoration: BoxDecoration(color: col, shape: BoxShape.circle),
            child: Icon(state == FieldState.error ? Icons.close_rounded : Icons.check_rounded, color: C.of(context).onStatus, size: 18),
          ),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title, style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w700, color: c.inkStrong)),
            if (message != null) Padding(padding: const EdgeInsets.only(top: 2), child: Text(message!, style: TextStyle(fontSize: 13, color: c.ink2))),
          ])),
        ]),
      ),
    );
  }
}
