import { defineConfig } from 'vite';

/** Полифилл Sber: сохраняет localStorage на устройствах Салют (см. SBER.md). Подключается только в сборке `--mode sber`. */
const SBER_STORAGE_POLYFILL = 'https://cdn-app.sberdevices.ru/shared-static/0.0.0/polyfills/cookie-ls-polyfill.min.js';

export default defineConfig(({ mode }) => ({
  // Relative asset paths make the build work both at a custom domain
  // and at https://username.github.io/repository-name/.
  base: './',
  server: {
    host: true,
  },
  // Сборка для Sber кладётся отдельно, чтобы не путать её с версией для GitHub Pages (dist/).
  build: mode === 'sber' ? { outDir: 'dist-sber' } : {},
  plugins: [
    {
      name: 'sber-storage-polyfill',
      // Обычный (не module) скрипт в начале head: выполняется раньше кода игры, который читает сохранение.
      transformIndexHtml: () => (mode === 'sber'
        ? [{ tag: 'script', attrs: { src: SBER_STORAGE_POLYFILL }, injectTo: 'head-prepend' as const }]
        : []),
    },
  ],
}));
