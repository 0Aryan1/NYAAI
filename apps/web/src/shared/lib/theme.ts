/**
 * Light, dark or the system's choice, kept in this browser only (a per-viewer convenience; storage may be blocked).
 */
export type ThemeChoice = 'system' | 'light' | 'dark';
const KEY = 'nyaai.theme';

/** Per-viewer convenience only; storage may be blocked, so every access is guarded. */
export function readTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', choice);
  try {
    if (choice === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    /* ignore */
  }
}
