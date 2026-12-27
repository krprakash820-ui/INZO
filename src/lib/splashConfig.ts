export interface BrandLetterStyle {
  char: string;
  gradientClass: string;
  glowColor: string;
  delayMs: number;
}

export const SPLASH_DISPLAY_DURATION_MS = 1550;
export const SPLASH_FADE_DURATION_MS = 250;

export const INZO_BRAND_LETTERS: readonly BrandLetterStyle[] = [
  {
    char: 'I',
    gradientClass: 'from-emerald-400 via-teal-300 to-cyan-400',
    glowColor: 'rgba(45, 212, 191, 0.55)',
    delayMs: 0,
  },
  {
    char: 'N',
    gradientClass: 'from-cyan-400 via-sky-400 to-indigo-400',
    glowColor: 'rgba(56, 189, 248, 0.55)',
    delayMs: 100,
  },
  {
    char: 'Z',
    gradientClass: 'from-indigo-400 via-violet-400 to-fuchsia-400',
    glowColor: 'rgba(167, 139, 250, 0.55)',
    delayMs: 200,
  },
  {
    char: 'O',
    gradientClass: 'from-amber-300 via-orange-400 to-rose-400',
    glowColor: 'rgba(251, 146, 60, 0.55)',
    delayMs: 300,
  },
] as const;

export function shouldShowStartupSplash(search: string): boolean {
  const clean = search.startsWith('?') ? search.slice(1) : search;
  const params = new URLSearchParams(clean);
  if (params.get('autostart') === '1' || params.get('nosplash') === '1') {
    return false;
  }
  return true;
}
