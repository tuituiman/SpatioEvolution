/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        // SpatioEvolution Design System
        spatio: {
          bg:              'rgb(var(--color-bg-rgb) / <alpha-value>)',
          surface:         'rgb(var(--color-surface-rgb) / <alpha-value>)',
          'surface-alt':   'rgb(var(--color-surface-alt-rgb) / <alpha-value>)',
          'surface-hover': 'rgb(var(--color-surface-hover-rgb) / <alpha-value>)',
          border:          'rgb(var(--color-border-rgb) / <alpha-value>)',
          primary:         'rgb(var(--color-primary-rgb) / <alpha-value>)',
          secondary:       'rgb(var(--color-secondary-rgb) / <alpha-value>)',
          accent:          'rgb(var(--color-accent-rgb) / <alpha-value>)',
          danger:          'rgb(var(--color-danger-rgb) / <alpha-value>)',
          success:         'rgb(var(--color-success-rgb) / <alpha-value>)',
          warning:         'rgb(var(--color-warning-rgb) / <alpha-value>)',
          muted:           'rgb(var(--color-muted-rgb) / <alpha-value>)',
          text:            'rgb(var(--color-text-rgb) / <alpha-value>)',
        },
      },
      fontFamily: {
        sans: ['Inter', 'Noto Sans Thai', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
      },
      animation: {
        'fade-in':    'fadeIn 0.3s ease-out',
        'slide-up':   'slideUp 0.4s ease-out',
        'pulse-slow': 'pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite',
      },
      keyframes: {
        fadeIn:  { from: { opacity: '0' },                   to: { opacity: '1' } },
        slideUp: { from: { opacity: '0', transform: 'translateY(10px)' }, to: { opacity: '1', transform: 'translateY(0)' } },
      },
      backdropBlur: { xs: '2px' },
    },
  },
  plugins: [],
}
