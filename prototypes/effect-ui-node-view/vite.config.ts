import { defineConfig } from "vite"

export default defineConfig({
  root: "page",
  server: { host: "127.0.0.1", port: 4701, strictPort: true, fs: { allow: [".."] } }
})
