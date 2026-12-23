import { en } from './i18n-en.ts';
import type { Language } from '../domain/agent-loop.ts';

const KEY = 'seohokim-loop:language';
function load(): Language {
  try { return typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === 'en' ? 'en' : 'ko'; } catch { return 'ko'; }
}
/** Fixed for the lifetime of the page: changing it reloads the window. */
export const language: Language = load();
export const locale = language === 'en' ? 'en-US' : 'ko-KR';

/** The Korean text is the key. Text without a translation is shown as it is. `{0}`, `{1}` mark inserted values. */
export function t(text: string, ...values: (string | number)[]): string {
  const template = language === 'en' ? en[text] ?? text : text;
  return values.length ? template.replace(/\{(\d)\}/g, (_match: string, index: string) => String(values[Number(index)] ?? '')) : template;
}
/** The choice for a usage limit, as shown in the setup and in a run's settings. */
export const limitRetryLabel = (minutes: number): string =>
  minutes < 0 ? t('기다리지 않고 멈춤') : minutes ? t('{0}분마다 다시 시도', minutes) : t('초기화 시각에 맞춰 다시 시도');
const PAGE = 'seohokim-loop:page';
/** The tab that was open when the language changed. It is kept only across that one reload. */
export const pageAfterReload: string | null = (() => {
  try { if (typeof sessionStorage === 'undefined') return null; const page = sessionStorage.getItem(PAGE); sessionStorage.removeItem(PAGE); return page; } catch { return null; }
})();
export function switchLanguage(next: Language, page: string): void {
  if (next === language) return;
  try { localStorage.setItem(KEY, next); sessionStorage.setItem(PAGE, page); } catch { return; }
  location.reload();
}
