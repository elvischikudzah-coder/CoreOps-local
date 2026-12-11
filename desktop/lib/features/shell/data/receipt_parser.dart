// A device's own reading of a receipt (text lines → the six fields). Same rules as the phone app
// (mobile/lib/features/receipts/data/receipt_parser.dart): keep the two in step.

final _money = RegExp(r'(\d{1,3}(?:[ .,]\d{3})*[.,]\d{2})(?!\d)');
final _iso = RegExp(r'\b(20\d{2})[-./ ]{1,2}(\d{1,2})[-./ ]{1,2}(\d{1,2})\b');
final _dmy = RegExp(r'\b(\d{1,2})[-./](\d{1,2})[-./](20\d{2}|\d{2})\b');
final _time = RegExp(r'\b([01]?\d|2[0-3])[:.]([0-5]\d)(?:[:.][0-5]\d)?\b');
final _number = RegExp(r'\b([A-Z]{1,5}[- /]?\d{3,}[A-Z0-9-]*)\b');
final _label = RegExp(r'^(receipt|invoice|tax|vat|date|time|description|amount|total|sub\s*total|change|cash|qty|item|thank|keep|tel|phone|www|cashier|till)\b', caseSensitive: false);

/// Normalises "1,845.00", "1.845.00", "1 845,00" to "1845.00".
String? _amount(String raw) {
  final m = RegExp(r'^(.*)[.,](\d{2})$').firstMatch(raw.replaceAll(' ', ''));
  if (m == null) return null;
  final whole = m.group(1)!.replaceAll(RegExp(r'[.,]'), '');
  final v = double.tryParse('$whole.${m.group(2)}');
  return v == null || v <= 0 ? null : v.toStringAsFixed(2);
}

/// The six receipt fields, from the phone's reading. Values are recognised by their shape
/// (receipts often print labels and values in separate columns). The server reads every
/// receipt again and compares; differences are flagged for a person to check.
Map<String, String?> parseReceipt(List<String> lines) {
  String? shop, number, date, time, currency, total;
  // Shop: the first line with real words that isn't a label, a file name or a value.
  for (final l in lines.take(8)) {
    final t = l.trim();
    if (t.contains(':') || _label.hasMatch(t) || RegExp(r'\.(png|jpe?g|pdf)$', caseSensitive: false).hasMatch(t)) continue;
    if (RegExp(r'[A-Za-z]{3,}').allMatches(t).isEmpty || _iso.hasMatch(t) || _money.hasMatch(t)) continue;
    if (RegExp(r'invoice|receipt', caseSensitive: false).hasMatch(t)) continue;
    shop = t;
    break;
  }
  for (final l in lines) {
    final a = _iso.firstMatch(l);
    if (a != null) { date = '${a.group(1)}-${a.group(2)!.padLeft(2, '0')}-${a.group(3)!.padLeft(2, '0')}'; break; }
    final b = _dmy.firstMatch(l);
    if (b != null) {
      final y = b.group(3)!.length == 2 ? '20${b.group(3)}' : b.group(3)!;
      date = '$y-${b.group(2)!.padLeft(2, '0')}-${b.group(1)!.padLeft(2, '0')}';
      break;
    }
  }
  for (final l in lines) {
    if (_iso.hasMatch(l) || _dmy.hasMatch(l)) continue;
    final m = _time.firstMatch(l);
    if (m != null) { time = '${m.group(1)!.padLeft(2, '0')}:${m.group(2)}'; break; }
  }
  for (final l in lines) {
    final u = l.toUpperCase();
    if (_iso.hasMatch(u) || _time.hasMatch(u) && !u.contains('NO')) continue;
    final m = _number.firstMatch(u.replaceAll(RegExp(r'^.*?(NO|NUMBER|#)[:.]?\s*'), ''));
    if (m != null && !RegExp(r'^(USD|ZIG|ZWG|ZAR)').hasMatch(m.group(1)!)) { number = m.group(1)!.replaceAll(' ', ''); break; }
  }
  final all = lines.join(' ').toUpperCase();
  if (RegExp(r'\bZI?G\b|\bZWG\b').hasMatch(all)) {
    currency = 'ZWG';
  } else if (RegExp(r'\bUSD\b|US\$').hasMatch(all)) {
    currency = 'USD';
  } else if (RegExp(r'\bZAR\b|\bRAND\b').hasMatch(all)) {
    currency = 'ZAR';
  }
  for (var k = 0; k < lines.length; k++) {
    final l = lines[k];
    if (RegExp(r'\b(grand\s*)?total\b|amount\s*due|to\s*pay', caseSensitive: false).hasMatch(l) && !RegExp(r'sub\s*-?total|total\s*items', caseSensitive: false).hasMatch(l)) {
      final m = _money.firstMatch(l) ?? (k + 1 < lines.length ? _money.firstMatch(lines[k + 1]) : null);
      if (m != null) total = _amount(m.group(1)!);
    }
  }
  if (total == null) {
    double best = 0;
    for (final l in lines) {
      for (final m in _money.allMatches(l)) {
        final v = double.tryParse(_amount(m.group(1)!) ?? '') ?? 0;
        if (v > best && v < 10000000) { best = v; total = v.toStringAsFixed(2); }
      }
    }
  }
  return {'shop': shop, 'number': number, 'date': date, 'time': time, 'currency': currency, 'total': total};
}
