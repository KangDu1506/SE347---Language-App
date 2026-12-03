namespace SE347.Services
{
    /// <summary>
    /// Đọc từ điển giao diện (wwwroot/assets/_lang/vi.json, en.json) ở phía server để SSR Razor
    /// render đúng ngôn ngữ ngay từ HTML đầu tiên, tránh nháy chữ Việt -> Anh khi chuyển trang.
    /// </summary>
    public interface IUiTextLocalizer
    {
        string CookieName { get; }
        string Version { get; }
        string ResolveLocale(HttpContext? httpContext);
        string? Translate(string locale, string key);
    }
}
