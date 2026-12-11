/** Vantora design tokens — v6: the "Finity" dashboard reference everywhere. Dark is the main look
 *  (black frame, charcoal cards, violet accent, cyan and pink secondaries); light mode is the same
 *  layout on a pale canvas. Every colour is a CSS variable (RGB channels, see styles.css), so the
 *  whole app switches between themes with one attribute: <html data-theme="dark|light">. */
const v = (name) => `rgb(var(--c-${name}) / <alpha-value>)`

module.exports = {
  content: [__dirname + '/app/index.html', __dirname + '/console/index.html', __dirname + '/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: { DEFAULT: v('primary'), deep: v('primary-deep'), navy: v('primary-navy'), medium: v('primary-medium'), light: v('primary-light'), pale: v('primary-pale'), tint: v('primary-tint') },
        'on-primary': v('on-primary'),
        // Highlighted stat card: black in light mode, charcoal in dark mode (white text on both).
        feature: v('feature'),
        chart: { 1: v('chart-1'), 2: v('chart-2'), 3: v('chart-3'), 4: v('chart-4'), 5: v('chart-5') },
        secondary: { DEFAULT: v('secondary'), tint: v('secondary-tint'), ink: v('secondary-ink') },
        coral: { DEFAULT: v('coral'), tint: v('coral-tint') },
        page: v('page'), frame: v('frame'), bg: v('bg'), surface: v('surface'), muted: v('muted'),
        ink: { DEFAULT: v('ink'), body: v('ink-body'), 2: v('ink-2'), 3: v('ink-3'), 4: v('ink-4'), strong: v('ink-strong') },
        line: v('line'),
        night: { DEFAULT: v('night'), 2: v('night-2'), line: v('night-line'), ink: v('night-ink'), dim: v('night-dim') },
        violet: { DEFAULT: v('violet'), tint: v('violet-tint') },
        cyan: { DEFAULT: v('cyan'), tint: v('cyan-tint') },
        success: { DEFAULT: v('success'), bg: v('success-bg'), ink: v('success-ink') },
        warning: { DEFAULT: v('warning'), bg: v('warning-bg'), ink: v('warning-ink') },
        error: { DEFAULT: v('error'), bg: v('error-bg'), ink: v('error-ink') },
      },
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', 'system-ui', 'sans-serif'],
        display: ['"Inter Variable"', 'Inter', 'system-ui', 'sans-serif'],
      },
      borderRadius: { card: '22px' },
      boxShadow: {
        card: 'none',
        lift: 'var(--shadow-lift)',
        pop: 'var(--shadow-pop)',
        float: 'var(--shadow-float)',
      },
    },
  },
  plugins: [],
}
