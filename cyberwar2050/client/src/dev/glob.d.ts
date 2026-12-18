// Vite's import.meta.glob, used only by the offline sandbox to pick up teammates' modules when present.
export {};
declare global {
  interface ImportMeta {
    glob<T = unknown>(pattern: string | string[], options?: { eager?: boolean; import?: string }): Record<string, () => Promise<T>>;
  }
}
