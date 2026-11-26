import 'package:coreops/features/receipts/data/receipt_parser.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('labels and values in separate columns (as ML Kit returns them)', () {
    final p = parseReceipt(['02_faint_zig.png', 'SUNRISE HARDWARE', 'TAX INVOICE / RECEIPT', 'Receipt No:', 'Date:', 'Time:', 'SH-193087', '2026-10-22',
        '09:17:44', 'Description', 'Amount', 'General goods / services', 'TOTAL: ZiG 1.845.00', 'Thank you for your business']);
    expect(p['shop'], 'SUNRISE HARDWARE');
    expect(p['number'], 'SH-193087');
    expect(p['date'], '2026-10-22');
    expect(p['time'], '09:17');
    expect(p['currency'], 'ZWG');
    expect(p['total'], '1845.00');
  });

  test('USD receipt with day/month/year date', () {
    final p = parseReceipt(['QUICKFUEL SERVICE STATION', 'Receipt No: QF-440128', 'Date: 29/08/2026', 'Time: 07:55', 'TOTAL: USD 42.00']);
    expect(p['shop'], 'QUICKFUEL SERVICE STATION');
    expect(p['number'], 'QF-440128');
    expect(p['date'], '2026-08-29');
    expect(p['currency'], 'USD');
    expect(p['total'], '42.00');
  });

  test('no currency printed: left empty, never assumed', () {
    expect(parseReceipt(['CORNER SHOP', 'TOTAL 12.50'])['currency'], isNull);
  });
}
