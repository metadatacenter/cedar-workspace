import {
  EnvironmentProviders,
  Injectable,
  InjectionToken,
  Provider,
  inject,
  signal,
} from "@angular/core";
import {
  InterpolationParameters,
  TranslateLoader,
  TranslateService,
  TranslationObject,
  provideTranslateService,
} from "@ngx-translate/core";
import { Observable, from, of } from "rxjs";
import en from "../assets/i18n/en.json";

/** The languages Workspace ships, in the order they are declared. */
export const languages = ["en", "hu"] as const;
export type Language = (typeof languages)[number];
export const fallbackLanguage: Language = "en";
export type TranslationMap = typeof en;

/**
 * The language to show, chosen from the browser's ordered preferences. The first
 * preference whose primary subtag Workspace supports wins, so `hu-HU` and `hu`
 * both select Hungarian and `en-GB` selects English. Without a supported
 * preference, Workspace uses English.
 */
export function detectLanguage(
  preferences: readonly string[] | undefined = globalThis.navigator?.languages,
): Language {
  for (const tag of preferences ?? []) {
    const primary = (tag.split(/[-_]/, 1)[0] ?? "").toLowerCase();
    const match = languages.find((language) => language === primary);
    if (match) return match;
  }
  return fallbackLanguage;
}

/**
 * English is compiled into the initial bundle as the fallback language; other
 * locales are code-split into their own chunks and loaded on demand so an
 * English load never downloads unused translations.
 */
const loadedTranslations: Partial<Record<Language, TranslationMap>> = { en };

export function registerWorkspaceTranslations(
  language: Language,
  map: TranslationMap,
): void {
  loadedTranslations[language] = map;
}

export async function loadWorkspaceTranslations(
  language: Language,
): Promise<TranslationMap> {
  const existing = loadedTranslations[language];
  if (existing) return existing;
  if (language === "hu") {
    try {
      const module = await import("../assets/i18n/hu.json");
      loadedTranslations.hu = module.default;
      return module.default;
    } catch {
      return en;
    }
  }
  return en;
}

export function startupFailureMessage(language: Language): string {
  return (loadedTranslations[language] ?? en).Errors.StartupFailed;
}

class BundledTranslationLoader implements TranslateLoader {
  getTranslation(language: string): Observable<TranslationObject> {
    const target = (languages as readonly string[]).includes(language)
      ? (language as Language)
      : fallbackLanguage;
    const cached = loadedTranslations[target];
    return cached ? of(cached) : from(loadWorkspaceTranslations(target));
  }
}

export const WORKSPACE_LANGUAGE = new InjectionToken<Language>(
  "WORKSPACE_LANGUAGE",
);

export function provideWorkspaceTranslations(
  language: Language = detectLanguage(),
): (Provider | EnvironmentProviders)[] {
  return [
    { provide: WORKSPACE_LANGUAGE, useValue: language },
    ...provideTranslateService({
      loader: { provide: TranslateLoader, useClass: BundledTranslationLoader },
      lang: language,
      fallbackLang: fallbackLanguage,
    }),
  ];
}

/**
 * Translation for code outside templates, where the `translate` pipe cannot
 * reach: status messages, confirmation questions and errors raised by
 * Workspace itself. Errors received from the server are shown as they arrive.
 */
const MAX_PLAIN_CACHE_ENTRIES = 512;

@Injectable({ providedIn: "root" })
export class I18n {
  private readonly translate = inject(TranslateService);
  readonly language = inject(WORKSPACE_LANGUAGE);
  readonly version = signal(0);
  private readonly plainCache = new Map<string, string>();

  constructor() {
    const invalidate = () => {
      this.plainCache.clear();
      this.version.update((v) => v + 1);
    };
    this.translate.onLangChange.subscribe(invalidate);
    this.translate.onTranslationChange.subscribe(invalidate);
    this.translate.onFallbackLangChange.subscribe(invalidate);
  }

  /** The text for `key`, or the key itself when neither language defines it. */
  t(key: string, params?: InterpolationParameters): string {
    if (params === undefined) {
      const cached = this.plainCache.get(key);
      if (cached !== undefined) return cached;
      const value: unknown = this.translate.instant(key);
      const resolved = typeof value === "string" ? value : key;
      // Do not cache unresolved keys (such as unknown server-supplied Status.*/Roles.* values)
      // and cap total entries so dynamic lookups cannot grow the map without bound.
      if (resolved !== key) {
        if (this.plainCache.size >= MAX_PLAIN_CACHE_ENTRIES) {
          const oldest = this.plainCache.keys().next().value;
          if (oldest !== undefined) this.plainCache.delete(oldest);
        }
        this.plainCache.set(key, resolved);
      }
      return resolved;
    }
    const value: unknown = this.translate.instant(key, params);
    return typeof value === "string" ? value : key;
  }

  /**
   * The text for `key` with a number in it, in the singular when the number is one. A message's
   * singular is its key with `One` appended. Hungarian keeps a noun singular after any number, so
   * its two texts read alike; English needs both. `params` defaults to `{ count }` and is passed
   * whole when the message names its number otherwise.
   */
  counted(key: string, count: number, params: InterpolationParameters = { count }): string {
    return this.t(count === 1 ? key + "One" : key, params);
  }

  /**
   * The text for `key` when a language defines it, and `fallback` otherwise.
   * Values received from the server, such as a role or a status, use this so
   * that one Workspace does not know yet is still shown rather than a raw key.
   */
  known(key: string, fallback: string): string {
    const value = this.t(key);
    return value === key ? fallback : value;
  }

  /**
   * The locale for formatting dates. English uses the caller's locale (`undefined` for the
   * browser's default locale); Hungarian uses `"hu-HU"`.
   */
  locale<T extends string | undefined>(english: T): T | "hu-HU" {
    return this.language === "hu" ? "hu-HU" : english;
  }
}
