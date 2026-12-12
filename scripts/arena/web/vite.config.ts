import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  root: import.meta.dirname,
  plugins: [tailwindcss()],
  define: {
    __DOCS_STATIC__: "true",
    __CANVAS_STUDIO_URL__: '""',
    __SEQUENCE_STUDIO_URL__: '""',
  },
  publicDir: false,
  build: { outDir: "../../../node_modules/.cache/arena-web", emptyOutDir: true },
});
