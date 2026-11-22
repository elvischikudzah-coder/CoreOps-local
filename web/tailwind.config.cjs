/** CoreOps design tokens — v5: teal palette from the Kezak sign-in reference
 *  (teal primary + deep-teal showcase panel, amber/coral accents, cool grey canvas),
 *  on the Metrix layout system (white 12px cards, Poppins figures, Inter text). */
module.exports = {
  content: [__dirname + '/app/index.html', __dirname + '/console/index.html', __dirname + '/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Teal: button #1E7F89, showcase panel #0F4148 → #2B6E74.
        primary: { DEFAULT: '#1E7F89', deep: '#176A73', navy: '#0F4148', medium: '#2E9AA4', light: '#7CC2C8', pale: '#CDE8EA', tint: '#EAF5F6' },
        // Amber accent (charts, counts, highlight cards).
        secondary: { DEFAULT: '#F4C152', tint: '#FDF6E3', ink: '#8A6414' },
        coral: { DEFAULT: '#EE7B5B', tint: '#FDEEE9' },
        bg: '#F3F6F7', surface: '#FFFFFF', muted: '#F1F5F6',
        ink: { DEFAULT: '#1F2F33', body: '#45545A', 2: '#6B7A80', 3: '#95A3A8', 4: '#BCC6CA', strong: '#13252A' },
        line: '#E6ECEE',
        night: { DEFAULT: '#0F4148', 2: '#15535B', line: '#24646C', ink: '#E2EFF0', dim: '#9DBFC3' },
        violet: { DEFAULT: '#7CC2C8', tint: '#EAF5F6' },
        cyan: { DEFAULT: '#1E7F89', tint: '#EAF5F6' },
        success: { DEFAULT: '#2F9461', bg: '#E5F4EC', ink: '#22704A' },
        warning: { DEFAULT: '#C98A1A', bg: '#FDF6E3', ink: '#8A6414' },
        error: { DEFAULT: '#D0574B', bg: '#FDEDEB', ink: '#A9443A' },
      },
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', 'system-ui', 'sans-serif'],
        display: ['Poppins', '"Inter Variable"', 'system-ui', 'sans-serif'],
      },
      borderRadius: { card: '12px' },
      boxShadow: {
        card: 'none',
        lift: '0 12px 32px -12px rgba(15,65,72,0.18)',
        pop: '0 12px 32px -8px rgba(15,65,72,0.26)',
        float: '0 24px 48px -16px rgba(4,30,34,0.55)',
      },
    },
  },
  plugins: [],
}
