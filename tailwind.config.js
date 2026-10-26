/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./views/**/*.ejs', './public/js/**/*.js', './src/utils/format.js', './src/config/navigation.js'],
  darkMode: 'class',
  safelist: [{ pattern: /^badge-(green|amber|red|blue|gray)$/ }, { pattern: /^alert-(success|error|info|warning)$/ }],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#f0f7f2', 100: '#dcece1', 200: '#bad9c5', 300: '#8ebfa2', 400: '#5f9f7b',
          500: '#3f825e', 600: '#2f684a', 700: '#26533c', 800: '#1f4331', 900: '#1a3729', 950: '#0d1f16',
        },
        gold: { 50: '#fcf8ea', 100: '#f7edc6', 200: '#efd98c', 300: '#e5c052', 400: '#d9a92b', 500: '#c08f1d', 600: '#a17016', 700: '#7e5316' },
        cream: { 50: '#fdfcf9', 100: '#faf7f0', 200: '#f3eee2', 300: '#e8e0cc' },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Helvetica Neue', 'Arial', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      boxShadow: { card: '0 1px 2px 0 rgb(16 24 16 / 0.05), 0 1px 3px 0 rgb(16 24 16 / 0.04)' },
    },
  },
  plugins: [],
};
