/** @type {import('tailwindcss').Config} */
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

module.exports = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  darkMode: 'class',
  theme: {
    extend: {
      // Process Notation world: every colour is a token defined in src/app/globals.css (light + dark).
      colors: {
        canvas: token('canvas'), // process-editor canvas (page ground)
        surface: token('surface'), // task box fill
        panel: token('panel'), // toolbars, header, secondary panels
        ink: {
          DEFAULT: token('ink'),
          2: token('ink-2'),
          3: token('ink-3'),
        },
        line: token('line'), // task-box stroke
        hairline: token('hairline'), // dividers, table rules
        flow: {
          DEFAULT: token('flow'), // sequence flows, actions, selection
          soft: token('flow-soft'),
          on: token('on-flow'), // text on a flow-coloured fill
        },
        gateway: {
          DEFAULT: token('gateway'), // pending / decision
          soft: token('gateway-soft'),
        },
        ok: { DEFAULT: token('ok'), soft: token('ok-soft') },
        err: { DEFAULT: token('err'), soft: token('err-soft') },
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      fontSize: {
        // Product scale, ratio ~1.2, fixed rem.
        xs: ['0.75rem', { lineHeight: '1rem' }],
        sm: ['0.8125rem', { lineHeight: '1.25rem' }],
        base: ['0.9375rem', { lineHeight: '1.5rem' }],
        lg: ['1.125rem', { lineHeight: '1.625rem' }],
        xl: ['1.375rem', { lineHeight: '1.875rem' }],
        '2xl': ['1.75rem', { lineHeight: '2.25rem' }],
      },
      borderRadius: {
        task: '12px', // BPMN task box
        control: '8px', // buttons, inputs
      },
      borderWidth: {
        stroke: '1.5px', // BPMN stroke
        thick: '3px', // active task / end event
      },
      boxShadow: {
        lift: '0 1px 2px rgb(16 24 40 / 0.06), 0 4px 12px -2px rgb(16 24 40 / 0.08)',
        pop: '0 2px 4px rgb(16 24 40 / 0.08), 0 12px 32px -8px rgb(16 24 40 / 0.22)',
      },
      maxWidth: {
        page: '76rem',
        prose: '70ch',
      },
      keyframes: {
        'token-travel': {
          '0%': { left: '0%', opacity: '0' },
          '12%': { opacity: '1' },
          '88%': { opacity: '1' },
          '100%': { left: '100%', opacity: '0' },
        },
        shimmer: {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
      },
      animation: {
        'token-travel': 'token-travel 1.6s cubic-bezier(0.16, 1, 0.3, 1) infinite',
        shimmer: 'shimmer 1.8s linear infinite',
      },
    },
  },
  plugins: [],
};
