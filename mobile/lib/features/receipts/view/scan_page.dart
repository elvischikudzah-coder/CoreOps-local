// Receipt scanner: line the receipt up in the frame, take the photo. Blurry, dark or glary photos
// are refused (retake). Next saves it and it's read in the background, even offline.
// "From device" picks receipts already on the phone instead (gallery photos, or photos and PDFs
// from files), several at once.
import 'dart:async';
import 'dart:io';

import 'package:camera/camera.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import 'package:vantora/core/offline/storage.dart';

import 'package:vantora/features/receipts/data/receipt_store.dart';
import 'package:vantora/core/ui/glass.dart';
import 'package:vantora/core/ui/theme.dart';

/// Guide frame as fractions of the photo (portrait): a tall receipt shape in the middle.
const _frame = [0.12, 0.10, 0.76, 0.80];

class ScanPage extends StatefulWidget {
  const ScanPage({super.key});
  @override
  State<ScanPage> createState() => _ScanPageState();
}

class _ScanPageState extends State<ScanPage> with WidgetsBindingObserver {
  CameraController? cam;
  String? error;
  bool busy = false, flash = false;
  Uint8List? shot; // cropped to the frame
  Quality? q;
  int saved = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _open();
  }

  Future<void> _open() async {
    try {
      final cams = await availableCameras();
      final back = cams.firstWhere((c) => c.lensDirection == CameraLensDirection.back, orElse: () => cams.first);
      final c = CameraController(back, ResolutionPreset.veryHigh, enableAudio: false, imageFormatGroup: ImageFormatGroup.jpeg);
      await c.initialize();
      await c.setFocusMode(FocusMode.auto);
      if (!mounted) return;
      setState(() => cam = c);
    } catch (e) {
      setState(() => error = 'The camera is not available: $e');
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.inactive) { cam?.dispose(); cam = null; }
    if (s == AppLifecycleState.resumed && cam == null) _open();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    cam?.dispose();
    super.dispose();
  }

  Future<void> _take() async {
    final c = cam;
    if (c == null || busy) return;
    setState(() => busy = true);
    try {
      final f = await c.takePicture();
      final bytes = await f.readAsBytes();
      final quality = await compute(measureQuality, {'bytes': bytes, 'frame': _frame});
      final cropped = await compute(cropToFrame, {'bytes': bytes, 'frame': _frame});
      if (mounted) setState(() { shot = cropped; q = quality; });
    } catch (e) {
      if (mounted) toast(context, 'Could not take the photo: $e');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  /// Receipts already on the phone: gallery photos or files (photos and PDFs), many at once.
  Future<void> _fromDevice() async {
    if (busy) return;
    final from = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => SafeArea(child: Column(mainAxisSize: MainAxisSize.min, children: [
        ListTile(leading: const Icon(Icons.photo_library_outlined), title: const Text('Gallery'), subtitle: const Text('Photos of receipts'), onTap: () => Navigator.pop(ctx, 'gallery')),
        ListTile(leading: const Icon(Icons.folder_open_outlined), title: const Text('Files'), subtitle: const Text('Photos or PDFs saved on the phone'), onTap: () => Navigator.pop(ctx, 'files')),
        const SizedBox(height: 8),
      ])),
    );
    if (from == null) return;
    setState(() => busy = true);
    try {
      List<File> picked;
      if (from == 'files') {
        final r = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: ['jpg', 'jpeg', 'png', 'webp', 'pdf']);
        picked = [for (final f in r) if (f.path != null) File(f.path!)];
      } else {
        // Sized for reading, not printing: keeps each receipt small on the device.
        final r = await ImagePicker().pickMultiImage(imageQuality: 85, maxWidth: 2200, maxHeight: 3200);
        picked = [for (final x in r) File(x.path)];
      }
      if (picked.isEmpty) return;
      final n = await Receipts.i.import(picked);
      unawaited(DeviceStorage.clearTemp());
      if (!mounted) return;
      setState(() => saved += n);
      toast(context, n == 0
          ? 'Those files aren’t photos or PDFs.'
          : '$n receipt${n == 1 ? '' : 's'} added — reading ${n == 1 ? 'it' : 'them'} in the background.');
    } catch (e) {
      if (mounted) toast(context, 'Could not add the files: $e');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _keep({required bool another}) async {
    final bytes = shot!;
    final scan = await Receipts.i.add(bytes);
    saved++;
    if (!mounted) return;
    if (another) {
      setState(() { shot = null; q = null; });
      toast(context, 'Saved. Reading it in the background — take the next one.', tone: ToastTone.success);
    } else {
      await Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => AnalyzingPage(scan: scan, image: bytes)));
    }
  }

  @override
  Widget build(BuildContext context) {
    if (shot != null) return _review(context);
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(backgroundColor: Colors.black, foregroundColor: Colors.white, title: Text(saved == 0 ? 'Scan receipt' : 'Scan receipt · $saved saved'), actions: [
        IconButton(tooltip: flash ? 'Flash off' : 'Flash on', icon: Icon(flash ? Icons.flash_on : Icons.flash_off), onPressed: cam == null ? null : () async {
          flash = !flash;
          await cam!.setFlashMode(flash ? FlashMode.torch : FlashMode.off);
          setState(() {});
        }),
      ]),
      body: error != null
          ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Column(mainAxisSize: MainAxisSize.min, children: [
              Text(error!, style: const TextStyle(color: Colors.white), textAlign: TextAlign.center),
              const SizedBox(height: 18),
              FilledButton.icon(onPressed: _fromDevice, icon: const Icon(Icons.photo_library_outlined), label: const Text('Pick from device')),
            ])))
          : cam == null
              ? const Center(child: CircularProgressIndicator())
              : Column(children: [
                  Expanded(
                    child: Center(
                      child: AspectRatio(
                        aspectRatio: 1 / cam!.value.aspectRatio,
                        child: GestureDetector(
                          onTapUp: (d) {
                            final box = context.findRenderObject() as RenderBox?;
                            if (box == null) return;
                            final p = Offset(d.localPosition.dx / box.size.width, d.localPosition.dy / box.size.height);
                            cam!.setFocusPoint(p);
                            cam!.setExposurePoint(p);
                          },
                          child: Stack(fit: StackFit.expand, children: [
                            CameraPreview(cam!),
                            CustomPaint(painter: _FramePainter()),
                            const Positioned(left: 0, right: 0, bottom: 14, child: Text('Fit the whole receipt inside the frame · tap to focus', textAlign: TextAlign.center,
                                style: TextStyle(color: Colors.white, fontSize: 13, shadows: [Shadow(blurRadius: 6)]))),
                          ]),
                        ),
                      ),
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 22),
                    child: Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [
                      // From device: receipts already on the phone.
                      SizedBox(width: 84, child: Column(mainAxisSize: MainAxisSize.min, children: [
                        Material(
                          color: Colors.white.withValues(alpha: .16), shape: const CircleBorder(),
                          child: IconButton(tooltip: 'Pick from device', iconSize: 26, padding: const EdgeInsets.all(13),
                              icon: const Icon(Icons.photo_library_outlined, color: Colors.white), onPressed: busy ? null : _fromDevice),
                        ),
                        const SizedBox(height: 6),
                        const Text('From device', style: TextStyle(color: Colors.white, fontSize: 12)),
                      ])),
                      GestureDetector(
                        onTap: _take,
                        child: Semantics(
                          button: true, label: 'Take photo',
                          child: Container(width: 76, height: 76, decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 4)),
                              padding: const EdgeInsets.all(5), child: Container(decoration: BoxDecoration(shape: BoxShape.circle, color: busy ? Colors.white38 : Colors.white))),
                        ),
                      ),
                      const SizedBox(width: 84),
                    ]),
                  ),
                ]),
    );
  }

  Widget _review(BuildContext context) {
    final c = C.of(context);
    final ok = q!.ok;
    return Scaffold(
      backgroundColor: c.frame,
      appBar: AppBar(title: const Text('Check the photo')),
      body: SafeArea(
        child: Column(children: [
          Expanded(child: Padding(padding: const EdgeInsets.fromLTRB(20, 8, 20, 12), child: ClipRRect(borderRadius: BorderRadius.circular(20), child: Image.memory(shot!, fit: BoxFit.contain)))),
          Container(
            margin: const EdgeInsets.symmetric(horizontal: 20),
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(color: (ok ? c.success : c.error).withValues(alpha: .12), borderRadius: BorderRadius.circular(14)),
            child: Row(children: [
              Icon(ok ? Icons.check_circle : Icons.blur_on, color: ok ? c.success : c.error),
              const SizedBox(width: 10),
              Expanded(child: Text(ok ? 'Sharp and readable.' : q!.problem!, style: TextStyle(color: ok ? c.success : c.error, fontWeight: FontWeight.w500))),
            ]),
          ),
          Padding(
            padding: const EdgeInsets.all(20),
            child: Column(children: [
              Row(children: [
                Expanded(child: OutlinedButton.icon(onPressed: () => setState(() { shot = null; q = null; }), icon: const Icon(Icons.refresh), label: const Text('Retake'))),
                const SizedBox(width: 12),
                Expanded(child: OutlinedButton.icon(onPressed: ok ? () => _keep(another: true) : null, icon: const Icon(Icons.add_a_photo_outlined), label: const Text('Save, scan another'))),
              ]),
              const SizedBox(height: 12),
              SizedBox(width: double.infinity, child: FilledButton(onPressed: ok ? () => _keep(another: false) : null, child: const Text('Next'))),
            ]),
          ),
        ]),
      ),
    );
  }
}

class _FramePainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size s) {
    final r = Rect.fromLTWH(_frame[0] * s.width, _frame[1] * s.height, _frame[2] * s.width, _frame[3] * s.height);
    final rr = RRect.fromRectAndRadius(r, const Radius.circular(18));
    canvas.drawDRRect(RRect.fromRectAndRadius(Offset.zero & s, Radius.zero), rr, Paint()..color = Colors.black.withValues(alpha: .45));
    final corner = Paint()..color = Colors.white..strokeWidth = 4..style = PaintingStyle.stroke..strokeCap = StrokeCap.round;
    const l = 28.0;
    for (final (o, dx, dy) in [(r.topLeft, 1.0, 1.0), (r.topRight, -1.0, 1.0), (r.bottomLeft, 1.0, -1.0), (r.bottomRight, -1.0, -1.0)]) {
      canvas.drawLine(o, o + Offset(l * dx, 0), corner);
      canvas.drawLine(o, o + Offset(0, l * dy), corner);
    }
  }

  @override
  bool shouldRepaint(_) => false;
}

/// "Analysing your receipt": the photo on a card with a scanning line, then the result. Leaving
/// is fine — reading carries on in the background and syncs when there's internet.
class AnalyzingPage extends StatefulWidget {
  final Scan scan;
  final Uint8List image;
  const AnalyzingPage({super.key, required this.scan, required this.image});
  @override
  State<AnalyzingPage> createState() => _AnalyzingPageState();
}

class _AnalyzingPageState extends State<AnalyzingPage> with SingleTickerProviderStateMixin {
  late final AnimationController line = AnimationController(vsync: this, duration: const Duration(milliseconds: 1800))..repeat(reverse: true);

  @override
  void dispose() {
    line.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return AnimatedBuilder(
      animation: Receipts.i,
      builder: (_, _) {
        final s = widget.scan;
        final reading = s.status == 'Reading';
        return Scaffold(
          backgroundColor: c.frame,
          appBar: AppBar(title: Text(reading ? 'Analysing' : 'Receipt saved')),
          body: SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(children: [
                Expanded(
                  child: Container(
                    decoration: BoxDecoration(color: c.surface, borderRadius: BorderRadius.circular(24), border: Border.all(color: c.line)),
                    clipBehavior: Clip.antiAlias,
                    child: LayoutBuilder(builder: (_, box) => Stack(fit: StackFit.expand, children: [
                      Padding(padding: const EdgeInsets.all(16), child: Image.memory(widget.image, fit: BoxFit.contain)),
                      if (reading)
                        AnimatedBuilder(animation: line, builder: (_, _) => Positioned(
                          top: 16 + Curves.easeInOut.transform(line.value) * (box.maxHeight - 32), left: 12, right: 12,
                          child: Container(height: 3, decoration: BoxDecoration(color: c.primary, borderRadius: BorderRadius.circular(2),
                              boxShadow: [BoxShadow(color: c.primary.withValues(alpha: .6), blurRadius: 14, spreadRadius: 2)])),
                        )),
                    ])),
                  ),
                ),
                const SizedBox(height: 20),
                if (reading) ...[
                  Text('Analysing your receipt', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w600, color: c.inkStrong)),
                  const SizedBox(height: 4),
                  Text('This should only take a few seconds', style: TextStyle(color: c.ink2)),
                ] else ...[
                  Text(s.total != null ? 'Total ${s.total}' : 'Saved', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700, color: c.inkStrong)),
                  const SizedBox(height: 4),
                  Text([s.shop, s.date].whereType<String>().join(' · '), style: TextStyle(color: c.ink2), textAlign: TextAlign.center),
                  const SizedBox(height: 6),
                  Text(s.status == 'Synced' ? 'Uploaded to Vantora.' : s.status == 'Uploading' ? 'Uploading…' : 'Will upload when you have internet.',
                      style: TextStyle(color: s.status == 'Synced' ? c.success : c.ink3, fontSize: 13)),
                  if (s.error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(s.error!, textAlign: TextAlign.center, style: TextStyle(color: c.warning, fontSize: 13))),
                ],
                const SizedBox(height: 20),
                Row(children: [
                  Expanded(child: OutlinedButton(onPressed: () => Navigator.pop(context), child: Text(reading ? 'Continue in background' : 'Done'))),
                  const SizedBox(width: 12),
                  Expanded(child: FilledButton(onPressed: () => Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => const ScanPage())), child: const Text('Scan another'))),
                ]),
              ]),
            ),
          ),
        );
      },
    );
  }
}
