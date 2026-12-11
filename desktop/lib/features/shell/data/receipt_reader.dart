import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:vantora_desktop/features/shell/data/receipt_parser.dart';

/// Reads receipt photos on this PC with the text reader built into Windows, like the phone app
/// reads them on the phone. The page sends the reading with the upload and the server keeps it
/// as it is (each device reads its own receipts).
class ReceiptReader {
  static const _channel = MethodChannel('vantora/receipt_reader');

  /// The reading of the image the page sent (base64): shop, number, date, time, currency, total
  /// and the text lines, as the phone app sends it. Null when there is no reader on this
  /// computer or the image can't be read; the server then reads it instead.
  static Future<Map<String, Object?>?> read(Object? base64Image) async {
    if (!Platform.isWindows || base64Image is! String || base64Image.isEmpty) return null;
    try {
      final raw = await _channel.invokeListMethod<String>('read', base64Decode(base64Image));
      final lines = (raw ?? const <String>[]).map((l) => l.trim()).where((l) => l.isNotEmpty).toList();
      if (lines.length < 2) return null;
      return {...parseReceipt(lines), 'lines': lines.take(200).toList()};
    } on PlatformException {
      return null;
    } on MissingPluginException {
      return null;
    } on FormatException {
      return null;
    }
  }
}
