using System.Security.Cryptography;
using System.Text.Json;

namespace SE347.Services
{
    public sealed class JsonUiTextLocalizer : IUiTextLocalizer
    {
        public const string DefaultCookieName = "se347.language";
        private static readonly IReadOnlyDictionary<string, string> EmptyDictionary =
            new Dictionary<string, string>(StringComparer.Ordinal);

        private readonly string _langDirectory;
        private readonly bool _autoReload;
        private readonly object _sync = new();

        private Snapshot _snapshot;

        public JsonUiTextLocalizer(IWebHostEnvironment environment)
        {
            var webRoot = string.IsNullOrWhiteSpace(environment.WebRootPath)
                ? Path.Combine(environment.ContentRootPath, "wwwroot")
                : environment.WebRootPath;
            _langDirectory = Path.Combine(webRoot, "assets", "_lang");
            _autoReload = environment.IsDevelopment();
            _snapshot = LoadSnapshot();
        }

        public string CookieName => DefaultCookieName;

        public string Version => GetSnapshot().Version;

        public string ResolveLocale(HttpContext? httpContext)
        {
            var cookie = httpContext?.Request.Cookies[DefaultCookieName];
            return string.Equals(cookie, "en", StringComparison.OrdinalIgnoreCase) ? "en" : "vi";
        }

        public string? Translate(string locale, string key)
        {
            if (string.IsNullOrWhiteSpace(key))
            {
                return null;
            }

            var snapshot = GetSnapshot();
            var normalized = string.Equals(locale, "en", StringComparison.OrdinalIgnoreCase) ? "en" : "vi";

            if (snapshot.Dictionaries.TryGetValue(normalized, out var active)
                && active.TryGetValue(key, out var translated))
            {
                return translated;
            }

            if (normalized != "vi"
                && snapshot.Dictionaries.TryGetValue("vi", out var fallback)
                && fallback.TryGetValue(key, out var viValue))
            {
                return viValue;
            }

            return null;
        }

        private Snapshot GetSnapshot()
        {
            if (!_autoReload)
            {
                return _snapshot;
            }

            var viWrite = GetLastWriteUtc(Path.Combine(_langDirectory, "vi.json"));
            var enWrite = GetLastWriteUtc(Path.Combine(_langDirectory, "en.json"));

            var current = _snapshot;
            if (current.ViWriteUtc == viWrite && current.EnWriteUtc == enWrite)
            {
                return current;
            }

            lock (_sync)
            {
                if (_snapshot.ViWriteUtc != viWrite || _snapshot.EnWriteUtc != enWrite)
                {
                    _snapshot = LoadSnapshot();
                }

                return _snapshot;
            }
        }

        private Snapshot LoadSnapshot()
        {
            var viPath = Path.Combine(_langDirectory, "vi.json");
            var enPath = Path.Combine(_langDirectory, "en.json");
            var viWrite = GetLastWriteUtc(viPath);
            var enWrite = GetLastWriteUtc(enPath);

            var (viBytes, viDict) = LoadFile(viPath);
            var (enBytes, enDict) = LoadFile(enPath);

            using var hasher = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            hasher.AppendData(viBytes);
            hasher.AppendData(enBytes);
            var version = Convert.ToHexString(hasher.GetHashAndReset())[..12].ToLowerInvariant();

            var dictionaries = new Dictionary<string, IReadOnlyDictionary<string, string>>(StringComparer.Ordinal)
            {
                ["vi"] = viDict,
                ["en"] = enDict
            };

            return new Snapshot(dictionaries, version, viWrite, enWrite);
        }

        private static (byte[] Bytes, IReadOnlyDictionary<string, string> Dictionary) LoadFile(string path)
        {
            if (!File.Exists(path))
            {
                return ([], EmptyDictionary);
            }

            try
            {
                var bytes = File.ReadAllBytes(path);
                var parsed = JsonSerializer.Deserialize<Dictionary<string, string>>(bytes);
                return (bytes, parsed ?? EmptyDictionary);
            }
            catch
            {
                return ([], EmptyDictionary);
            }
        }

        private static DateTime GetLastWriteUtc(string path) =>
            File.Exists(path) ? File.GetLastWriteTimeUtc(path) : DateTime.MinValue;

        private sealed record Snapshot(
            IReadOnlyDictionary<string, IReadOnlyDictionary<string, string>> Dictionaries,
            string Version,
            DateTime ViWriteUtc,
            DateTime EnWriteUtc);
    }
}
