import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/client/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Manrope"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['"Barlow Condensed"', 'ui-sans-serif', 'system-ui', 'sans-serif']
      },
      colors: {
        pitch: {
          950: '#050c0a',
          900: '#07120f',
          850: '#0a1915',
          800: '#0d211b',
          700: '#143128',
          600: '#1e4639'
        },
        lime: {
          300: '#c8f56a',
          400: '#a8e63f',
          500: '#85cc22'
        },
        amber: {
          400: '#ffb347',
          500: '#f59e0b'
        }
      },
      boxShadow: {
        glow: '0 0 30px -8px rgba(168, 230, 63, 0.45)',
        card: '0 18px 50px -24px rgba(0, 0, 0, 0.85)'
      },
      keyframes: {
        'ball-in': {
          '0%': { opacity: '0', transform: 'translateY(-10px) scale(0.97)' },
          '100%': { opacity: '1', transform: 'translateY(0) scale(1)' }
        },
        'soft-pulse': {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.35' }
        },
        'rise': {
          '0%': { opacity: '0', transform: 'translateY(8px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' }
        },
        'shimmer': {
          '0%': { backgroundPosition: '-400px 0' },
          '100%': { backgroundPosition: '400px 0' }
        }
      },
      animation: {
        'ball-in': 'ball-in 260ms ease-out',
        'soft-pulse': 'soft-pulse 1.4s ease-in-out infinite',
        rise: 'rise 260ms ease-out',
        shimmer: 'shimmer 1.6s linear infinite'
      }
    }
  },
  plugins: []
} satisfies Config;
