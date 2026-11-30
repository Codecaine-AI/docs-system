export const DEFAULT_DEV_UI_PORT = 4801;

export function devUiOrigins(port: number): string[] {
  return [`http://localhost:${port}`, `http://127.0.0.1:${port}`];
}
