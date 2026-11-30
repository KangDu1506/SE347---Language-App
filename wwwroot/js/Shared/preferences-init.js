// Run before stylesheets so a saved dark theme is applied before the first paint.
(() => {
    const read = key => { try { return localStorage.getItem(key); } catch { return null; } };
    const savedTheme = read('se347.theme');
    const themePreference = ['light', 'dark', 'system'].includes(savedTheme) ? savedTheme : 'light';
    document.documentElement.dataset.theme = themePreference === 'system'
        ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
        : themePreference;
    document.documentElement.lang = read('se347.language') === 'en' ? 'en' : 'vi';
})();
