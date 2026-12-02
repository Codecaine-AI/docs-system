// Bootstrap: the main process is the Effect program in src/electron, bundled by `bun run build:electron`.
import('./dist/main.mjs').catch((error) => { console.error(error); process.exit(1); });
