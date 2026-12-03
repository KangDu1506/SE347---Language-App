// Run before stylesheets so a saved theme and language are synced before the first paint.
(() => {
    const read = key => { try { return localStorage.getItem(key); } catch { return null; } };
    const savedTheme = read('se347.theme');
    const themePreference = ['light', 'dark', 'system'].includes(savedTheme) ? savedTheme : 'light';
    document.documentElement.dataset.theme = themePreference === 'system'
        ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
        : themePreference;

    const savedLang = read('se347.language');
    if (savedLang === 'en' || savedLang === 'vi') {
        document.documentElement.lang = savedLang;
        try {
            if (!document.cookie.split('; ').includes(`se347.language=${savedLang}`)) {
                document.cookie = `se347.language=${savedLang}; path=/; max-age=31536000; SameSite=Lax`;
            }
        } catch { /* Cookie unavailable; localStorage still works. */ }
    } else if (document.documentElement.lang !== 'en') {
        document.documentElement.lang = 'vi';
    }
})();
