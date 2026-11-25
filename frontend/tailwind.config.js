/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        // Space Grotesk carries headlines and large numerals; IBM Plex Sans
        // carries interface text; IBM Plex Mono carries scores, timers and IDs.
        display: ['"Space Grotesk"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        sans: ['"IBM Plex Sans"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        ink: {
          DEFAULT: '#14181F',
          900: '#14181F',
          800: '#232A35',
          700: '#333C4A',
          600: '#475161',
          500: '#5C6B7F',
          400: '#7E8B9C',
          300: '#A6B0BE',
          200: '#C9D1DB',
          100: '#E3E8EF',
          50: '#F2F5F9',
        },
        paper: '#FBFCFD',
        // Primary. A sharper, more specific cobalt than Tailwind's blue-600.
        cobalt: {
          50: '#EEF1FE',
          100: '#DCE2FD',
          200: '#BAC5FB',
          300: '#8E9EF5',
          400: '#5F76EF',
          500: '#3D55E8',
          600: '#1F3AE0',
          700: '#1A2FB8',
          800: '#172791',
          900: '#131F73',
        },
        // Reserved exclusively for AI-generated and AI-scored surfaces, so the
        // colour itself tells the user a model was involved.
        violet: {
          50: '#F3EEFE',
          100: '#E7DDFD',
          200: '#CFBBFA',
          500: '#7B4FEE',
          600: '#6D3BEB',
          700: '#5628C4',
        },
        // Score semantics. Kept distinct from the primary so a blue button is
        // never mistaken for a grade.
        pass: { 50: '#E8F6EE', 100: '#CDEBDB', 500: '#12A25E', 600: '#0E8A4F', 700: '#0A6B3D' },
        warn: { 50: '#FDF5E3', 100: '#FAE9C2', 500: '#D18F00', 600: '#B47800', 700: '#8C5D00' },
        fail: { 50: '#FCEDEC', 100: '#F8D6D3', 500: '#E04A41', 600: '#D0342C', 700: '#A62822' },
      },
      fontSize: {
        '2xs': ['0.6875rem', { lineHeight: '1rem', letterSpacing: '0.04em' }],
      },
      letterSpacing: {
        eyebrow: '0.12em',
      },
      borderRadius: {
        card: '14px',
      },
      boxShadow: {
        // Cool-tinted rather than neutral black, so shadows sit in the palette.
        xs: '0 1px 2px 0 rgba(20, 24, 31, 0.05)',
        sm: '0 1px 3px 0 rgba(20, 24, 31, 0.07), 0 1px 2px -1px rgba(20, 24, 31, 0.05)',
        md: '0 4px 12px -2px rgba(20, 24, 31, 0.08), 0 2px 4px -2px rgba(20, 24, 31, 0.05)',
        lg: '0 12px 28px -6px rgba(20, 24, 31, 0.12), 0 4px 8px -4px rgba(20, 24, 31, 0.06)',
        ring: '0 0 0 3px rgba(31, 58, 224, 0.16)',
      },
      keyframes: {
        'fade-up': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'grow-bar': { from: { transform: 'scaleX(0)' }, to: { transform: 'scaleX(1)' } },
        'slide-in-right': {
          from: { opacity: '0', transform: 'translateX(12px)' },
          to: { opacity: '1', transform: 'translateX(0)' },
        },
        shimmer: { from: { backgroundPosition: '-200% 0' }, to: { backgroundPosition: '200% 0' } },
      },
      animation: {
        'fade-up': 'fade-up 0.5s cubic-bezier(0.16, 1, 0.3, 1) both',
        'fade-in': 'fade-in 0.4s ease both',
        'slide-in-right': 'slide-in-right 0.25s cubic-bezier(0.16, 1, 0.3, 1) both',
        shimmer: 'shimmer 1.6s linear infinite',
      },
    },
  },
  plugins: [],
};
