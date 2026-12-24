using System.Text;
using System.Xml;
using System.Xml.Linq;

namespace SE347.Endpoints
{
    /// <summary>
    /// Dynamic SEO endpoints (/robots.txt and /sitemap.xml) reflecting the active request host.
    /// Lists only public, indexable pages (/ and /Account/Terms) and reuses wwwroot/robots.txt
    /// as the directive source of truth.
    /// </summary>
    public static class SeoEndpoints
    {
        private static readonly XNamespace SitemapNamespace = "http://www.sitemaps.org/schemas/sitemap/0.9";
        private static readonly XmlWriterSettings SitemapXmlSettings = new()
        {
            Encoding = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false),
            Indent = true,
            IndentChars = "  ",
            NewLineChars = "\n",
            OmitXmlDeclaration = false
        };

        private static readonly string[] FallbackRobotsDirectives =
        [
            "User-agent: *",
            "Allow: /",
            "Disallow: /Index",
            "Disallow: /Study",
            "Disallow: /Lesson",
            "Disallow: /Flashcard",
            "Disallow: /Result",
            "Disallow: /PracticeTest",
            "Disallow: /TrialTest",
            "Disallow: /Ranking",
            "Disallow: /CreateQuiz",
            "Disallow: /Chat",
            "Disallow: /Account/Profile",
            "Disallow: /Account/Login",
            "Disallow: /Account/Signup",
            "Disallow: /Account/Authentication",
            "Disallow: /Account/ForgetPassword",
            "Disallow: /Account/ResetPassword",
            "Disallow: /LessonDetail",
            "Disallow: /api/",
            "Disallow: /health"
        ];

        public static IEndpointRouteBuilder MapSeoEndpoints(this IEndpointRouteBuilder app, IWebHostEnvironment environment)
        {
            var template = LoadRobotsTemplate(environment);

            app.MapMethods("/sitemap.xml", [HttpMethods.Get, HttpMethods.Head], (HttpContext context) =>
            {
                var baseUrl = ResolveBaseUrl(context.Request, template.FallbackOrigin);
                var urls = new[]
                {
                    $"{baseUrl}/",
                    $"{baseUrl}/Account/Terms"
                };

                var xmlBytes = SerializeSitemap(urls);
                SetCacheHeaders(context.Response);
                return Results.Bytes(xmlBytes, "application/xml; charset=utf-8");
            }).AllowAnonymous();

            app.MapMethods("/robots.txt", [HttpMethods.Get, HttpMethods.Head], (HttpContext context) =>
            {
                var baseUrl = ResolveBaseUrl(context.Request, template.FallbackOrigin);
                var body = string.Join('\n',
                    [.. template.DirectiveLines, string.Empty, $"Sitemap: {baseUrl}/sitemap.xml", string.Empty]);

                SetCacheHeaders(context.Response);
                return Results.Text(body, "text/plain; charset=utf-8");
            }).AllowAnonymous();

            return app;
        }

        private static void SetCacheHeaders(HttpResponse response)
        {
            response.Headers.CacheControl = "public, max-age=3600";
            response.Headers.Vary = "Host";
        }

        private static string ResolveBaseUrl(HttpRequest request, string? fallbackOrigin)
        {
            if (request.Host.HasValue)
            {
                var pathBase = request.PathBase.HasValue ? request.PathBase.Value?.TrimEnd('/') : string.Empty;
                return $"{request.Scheme}://{request.Host}{pathBase}".TrimEnd('/');
            }

            return string.IsNullOrWhiteSpace(fallbackOrigin)
                ? "https://localhost"
                : fallbackOrigin.TrimEnd('/');
        }

        private static byte[] SerializeSitemap(IEnumerable<string> urls)
        {
            var document = new XDocument(
                new XDeclaration("1.0", "utf-8", null),
                new XElement(SitemapNamespace + "urlset",
                    urls.Select(url => new XElement(SitemapNamespace + "url",
                        new XElement(SitemapNamespace + "loc", url)))));

            using var stream = new MemoryStream();
            using (var writer = XmlWriter.Create(stream, SitemapXmlSettings))
            {
                document.Save(writer);
            }

            // Ensure trailing newline to match generated static file formatting.
            stream.WriteByte((byte)'\n');
            return stream.ToArray();
        }

        private static RobotsTemplate LoadRobotsTemplate(IWebHostEnvironment environment)
        {
            var webRoot = string.IsNullOrWhiteSpace(environment.WebRootPath)
                ? Path.Combine(environment.ContentRootPath, "wwwroot")
                : environment.WebRootPath;
            var robotsPath = Path.Combine(webRoot, "robots.txt");

            if (!File.Exists(robotsPath))
            {
                return new RobotsTemplate(FallbackRobotsDirectives, null);
            }

            var lines = File.ReadAllLines(robotsPath);
            var directives = new List<string>(lines.Length);
            string? fallbackOrigin = null;

            foreach (var rawLine in lines)
            {
                var line = rawLine.TrimEnd();
                if (line.TrimStart().StartsWith("Sitemap:", StringComparison.OrdinalIgnoreCase))
                {
                    var rawUrl = line[(line.IndexOf(':') + 1)..].Trim();
                    if (Uri.TryCreate(rawUrl, UriKind.Absolute, out var parsed))
                    {
                        fallbackOrigin = parsed.GetLeftPart(UriPartial.Authority);
                    }
                    continue;
                }

                if (string.IsNullOrWhiteSpace(line))
                {
                    continue;
                }

                directives.Add(line);
            }

            return new RobotsTemplate(
                directives.Count > 0 ? directives : FallbackRobotsDirectives,
                fallbackOrigin);
        }

        private sealed record RobotsTemplate(IReadOnlyList<string> DirectiveLines, string? FallbackOrigin);
    }
}
