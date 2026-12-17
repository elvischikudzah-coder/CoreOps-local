// Opening a notification: its link (a web path such as "/expenses/all?open=…") goes to the same
// item on the phone. Pages that are only on the web and desktop say so.
import 'package:flutter/material.dart';

import 'package:vantora/core/ui/glass.dart';
import 'package:vantora/features/expenses/view/expenses_screen.dart';
import 'package:vantora/features/food/view/food_screen.dart';
import 'package:vantora/features/modules/view/desktop_only.dart';
import 'package:vantora/features/receipts/view/receipts_screen.dart';
import 'package:vantora/features/requests/view/requests_screen.dart';
import 'package:vantora/features/vehicle/view/vehicle_screen.dart';

/// The phone screen for a notification link, or null when it has no link.
Widget? pageForLink(String? link, {String title = 'This page'}) {
  if (link == null || link.isEmpty) return null;
  final uri = Uri.parse(link);
  final path = uri.path;
  final open = uri.queryParameters['open'];
  if (path.startsWith('/my-vehicle')) return const VehicleScreen();
  if (path.startsWith('/expenses')) return open != null ? ExpenseDetail(id: open) : const ExpensesScreen();
  if (path.startsWith('/petty-cash/mine') || path.startsWith('/requests/mine')) {
    return open != null ? RequestDetail(id: open) : RequestsScreen(kind: path.startsWith('/petty') ? 'petty_cash' : 'general');
  }
  if (path.startsWith('/ocr/receipts')) return const ReceiptsTab();
  if (path.startsWith('/meals')) return const FoodTab();
  return DesktopOnly(title: title);
}

void openLink(BuildContext context, String? link, {String title = 'This page'}) {
  final page = pageForLink(link, title: title);
  if (page == null) return;
  Navigator.push(context, MaterialPageRoute(builder: (_) => asPage(page)));
}
