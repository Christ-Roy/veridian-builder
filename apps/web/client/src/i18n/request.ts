import { DEFAULT_LANGUAGE, Language } from '@onlook/constants';
import { getRequestConfig } from 'next-intl/server';
import { cookies } from 'next/headers';

export default getRequestConfig(async () => {
    const locale = await getLanguage();
    return {
        locale,
        messages: (await import(`../../messages/${locale}.json`)).default,
    };
});

// Le français est la langue par défaut : seul un choix explicite (cookie `locale`) la remplace.
export async function getLanguage(): Promise<Language> {
    const cookieStore = await cookies();
    const locale = cookieStore.get('locale')?.value;

    if (locale && Object.values(Language).includes(locale as Language)) {
        return locale as Language;
    }
    return DEFAULT_LANGUAGE;
}
