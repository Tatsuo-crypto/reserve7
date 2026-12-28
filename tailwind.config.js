/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
    // BE-1: src/lib や src/hooks にも className 文字列を持つファイルがある
    // (reservation-colors.ts, constants.ts など)。ここを含めないと Tailwind が
    // クラスを検出できず、そのクラスだけ CSS が生成されない = 無色で表示される。
    // 新しいディレクトリに className を置くときは必ずここに追加すること。
    './src/lib/**/*.{js,ts,jsx,tsx,mdx}',
    './src/hooks/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      // Compact typography shared by member, admin, and trainer screens.
      fontSize: {
        xs: ['0.75rem', { lineHeight: '1rem' }],
        sm: ['0.8125rem', { lineHeight: '1.25rem' }],
        base: ['0.875rem', { lineHeight: '1.5rem' }],
        lg: ['0.9375rem', { lineHeight: '1.5rem' }],
        xl: ['1rem', { lineHeight: '1.5rem' }],
        '2xl': ['1.125rem', { lineHeight: '1.75rem' }],
        '3xl': ['1.25rem', { lineHeight: '1.75rem' }],
      },
      fontWeight: {
        semibold: '500',
        bold: '600',
      },
      letterSpacing: {
        tighter: '0', tight: '0', normal: '0', wide: '0', wider: '0', widest: '0',
      },
      borderRadius: {
        md: '0.5rem',
        lg: '0.5rem',
        xl: '0.5rem',
        '2xl': '0.5rem',
        '3xl': '0.75rem',
      },
      boxShadow: {
        sm: '0 1px 2px rgb(24 24 27 / 0.025)',
        DEFAULT: '0 2px 6px rgb(24 24 27 / 0.035)',
        md: '0 4px 12px rgb(24 24 27 / 0.045)',
        lg: '0 8px 24px rgb(24 24 27 / 0.065)',
        xl: '0 12px 32px rgb(24 24 27 / 0.09)',
        '2xl': '0 16px 40px rgb(24 24 27 / 0.11)',
      },
      backgroundImage: {
        'gradient-radial': 'radial-gradient(var(--tw-gradient-stops))',
        'gradient-conic':
          'conic-gradient(from 180deg at 50% 50%, var(--tw-gradient-stops))',
      },
      fontFamily: {
        // N-4: 日本語UIのための日本語フォント。globals.cssで読み込んだCSS変数を参照する。
        sans: ['var(--font-noto-sans-jp)', 'sans-serif'],
      },
      colors: {
        // Store themes share the same utility classes; status and booking colors stay independent.
        brand: {
          50: 'rgb(var(--color-brand-50) / <alpha-value>)',
          100: 'rgb(var(--color-brand-100) / <alpha-value>)',
          200: 'rgb(var(--color-brand-200) / <alpha-value>)',
          300: 'rgb(var(--color-brand-300) / <alpha-value>)',
          400: 'rgb(var(--color-brand-400) / <alpha-value>)',
          500: 'rgb(var(--color-brand-500) / <alpha-value>)',
          600: 'rgb(var(--color-brand-600) / <alpha-value>)',
          700: 'rgb(var(--color-brand-700) / <alpha-value>)',
          800: 'rgb(var(--color-brand-800) / <alpha-value>)',
          900: 'rgb(var(--color-brand-900) / <alpha-value>)',
        },
        // O-1: 「状態色」レイヤー。達成度・状態表示の文脈でのみ使う(装飾には使わない)。
        // 緑=達成/安全圏、赤=明確な超過・警告。実体はTailwind標準スケールのエイリアス。
        // Q-4: 黒ベースでのバッジ用に300番台を追加(bg-state-*-500/15 + text-state-*-300の
        // ダークバッジパターンで使用)。400番台はグラフ系列色など、300よりやや強調したい
        // 個別用途向けに追加(Q-3のグラフ調整で使用予定)。
        state: {
          success: {
            50: '#ecfdf5', 100: '#d1fae5', 300: '#6ee7b7', 400: '#34d399', 500: '#10b981', 600: '#059669', 700: '#047857',
          },
          danger: {
            50: '#fef2f2', 100: '#fee2e2', 300: '#fca5a5', 400: '#f87171', 500: '#ef4444', 600: '#dc2626', 700: '#b91c1c',
          },
        },
        // Q-6: ベース色(白/黒どちらにも対応)のセマンティックトークン。
        // globals.cssのCSS変数を参照するため、値そのものはここにハードコードしない。
        // PR-Q2で変数値をzinc系に差し替えるだけで、bg-surface-*/text-*/border-*を
        // 使っている全箇所が黒ベースに切り替わる(直書きクラスの再置換をしない)。
        surface: {
          base: 'rgb(var(--color-surface-base) / <alpha-value>)',
          raised: 'rgb(var(--color-surface-raised) / <alpha-value>)',
          overlay: 'rgb(var(--color-surface-overlay) / <alpha-value>)',
        },
        text: {
          primary: 'rgb(var(--color-text-primary) / <alpha-value>)',
          secondary: 'rgb(var(--color-text-secondary) / <alpha-value>)',
          muted: 'rgb(var(--color-text-muted) / <alpha-value>)',
        },
        // Q-2: 境界線は「white/10」「white/20」という固定の不透明度指定のため、
        // 他トークンと違い<alpha-value>プレースホルダーを使わずアルファ値を固定する
        // (border-border-subtle/50のような呼び出し側での上書きは想定しない)。
        border: {
          subtle: 'rgb(var(--color-border-subtle) / 0.1)',
          strong: 'rgb(var(--color-border-strong) / 0.2)',
        },
      },
    },
  },
  plugins: [],
}
