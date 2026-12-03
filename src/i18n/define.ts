export type Locale = "en" | "fi";
export const LOCALES: readonly Locale[] = ["en", "fi"];

/**
 * One message namespace. English is the source of truth for keys; Finnish must
 * provide every key (the type check fails otherwise). Use {name} placeholders.
 */
export function defineMessages<const E extends Record<string, string>>(
  en: E,
  fi: { [K in keyof E]: string },
): { en: E; fi: { [K in keyof E]: string } } {
  return { en, fi };
}

export function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
