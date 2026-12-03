import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/vite';

// Keep the stylesheets and the design-system font files together under their
// original names, with relative font URLs so a host can serve them at any path.
export default {
  base: './',
  plugins: [tailwind()],
  build: {
    outDir: 'dist/styles',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        docs: fileURLToPath(new URL('./src/styles.css', import.meta.url)),
        editor: fileURLToPath(new URL('./src/editor.css', import.meta.url)),
      },
      output: { assetFileNames: '[name][extname]' },
    },
  },
};
