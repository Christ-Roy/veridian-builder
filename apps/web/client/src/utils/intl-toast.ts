type ToastValues = Record<string, string | number>;
type ToastTranslator = (key: string, values?: ToastValues) => string;

let translator: ToastTranslator | null = null;

/**
 * Registers the next-intl translator (namespace `ui.toasts`) so that code living outside
 * React components (MobX stores, helpers) can show localized toasts.
 * Registered once by `HostingProvider`, which is mounted for every editor page.
 */
export const setToastTranslator = (fn: ToastTranslator | null) => {
    translator = fn;
};

/** Returns the localized message for `key`, or `fallback` (English) if no translator is registered. */
export const tToast = (key: string, fallback: string, values?: ToastValues): string => {
    if (!translator) {
        return fallback;
    }
    try {
        return translator(key, values);
    } catch {
        return fallback;
    }
};
