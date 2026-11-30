export enum Language {
    French = 'fr',
    English = 'en',
}

export const LANGUAGE_DISPLAY_NAMES: Record<Language, string> = {
    [Language.French]: 'Français',
    [Language.English]: 'English',
} as const;

// Le français est la langue par défaut de Veridian Builder.
export const DEFAULT_LANGUAGE = Language.French;
