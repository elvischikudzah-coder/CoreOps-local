import {
  Banknote, Building2, Car, ChartLine, ChefHat, FileBarChart, FileCheck, FileText, History, House, Laptop, LayoutDashboard, MapPin,
  MonitorSmartphone, Puzzle, Flame, ScanText, Blocks, Receipt, Scale, ScanLine, Settings, ShieldCheck, TriangleAlert, User, Users, Utensils, Wallet, Wrench, Circle,
  CirclePlus, List, Clock, CircleCheck, CircleX, CalendarDays, ClipboardCheck, UserRoundPlus, UserRoundCog, Link2, Map, CircleDot, Hourglass, Gauge,
  CarFront, MessageSquareWarning, Activity, ClipboardPlus,
} from 'lucide-react'

const MAP: Record<string, any> = {
  house: House, receipt: Receipt, 'scan-line': ScanLine, 'file-text': FileText, wallet: Wallet, utensils: Utensils, laptop: Laptop,
  'map-pin': MapPin, 'chef-hat': ChefHat, car: Car, 'monitor-smartphone': MonitorSmartphone, user: User, 'layout-dashboard': LayoutDashboard,
  'triangle-alert': TriangleAlert, banknote: Banknote, 'file-check': FileCheck, 'file-bar-chart': FileBarChart, 'chart-line': ChartLine,
  'car-front': CarFront, 'issue': MessageSquareWarning, activity: Activity, 'clipboard-plus': ClipboardPlus,
  users: Users, 'building-2': Building2, 'shield-check': ShieldCheck, scale: Scale, puzzle: Puzzle, history: History, settings: Settings, wrench: Wrench, flame: Flame, 'scan-text': ScanText, blocks: Blocks,
  // Sub-page icons (sidebar sections list their pages directly).
  plus: CirclePlus, list: List, clock: Clock, check: CircleCheck, x: CircleX, calendar: CalendarDays, clipboard: ClipboardCheck,
  'user-plus': UserRoundPlus, 'user-clock': UserRoundCog, link: Link2, map: Map, dot: CircleDot, hourglass: Hourglass, gauge: Gauge,
}

export function NavIcon({ name, className = 'h-[18px] w-[18px]' }: { name: string; className?: string }) {
  const I = MAP[name] ?? Circle
  return <I aria-hidden className={className} strokeWidth={1.75} />
}

/** Icon for a sub-page, picked from its label (falls back to the section's own icon). */
export function childIcon(label: string, parentIcon: string): string {
  const l = label.toLowerCase()
  const rules: [RegExp, string][] = [
    [/^overview \(map/, 'map'],
    [/^overview/, 'layout-dashboard'],
    [/invite/, 'user-plus'],
    [/guest/, 'user-clock'],
    [/^(new|add|upload|request|create)/, 'plus'],
    [/issue|my reports|report an issue/, 'issue'],
    [/mileage/, 'gauge'],
    [/scan/, 'scan-text'],
    [/pending|needs review|waiting/, 'clock'],
    [/in progress/, 'hourglass'],
    [/approved|resolved|paid|completed/, 'check'],
    [/rejected/, 'x'],
    [/^open$/, 'dot'],
    [/summary|monthly/, 'calendar'],
    [/daily/, 'utensils'],
    [/checklist/, 'clipboard'],
    [/cross-portal/, 'link'],
    [/^groups$/, 'shield-check'],
    [/by department/, 'building-2'],
    [/by employee/, 'users'],
    [/vehicle/, 'car'],
    [/service record/, 'wrench'],
    [/registry/, 'list'],
    [/extracted|receipts$/, 'receipt'],
    [/^(all|my) /, 'list'],
  ]
  return rules.find(([re]) => re.test(l))?.[1] ?? parentIcon
}
