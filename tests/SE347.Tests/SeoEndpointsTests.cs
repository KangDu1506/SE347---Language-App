using System.Net;
using System.Xml.Linq;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;

namespace SE347.Tests
{
    public class SeoEndpointsTests : IClassFixture<LessonApiFactory>
    {
        private readonly LessonApiFactory _factory;

        public SeoEndpointsTests(LessonApiFactory factory) => _factory = factory;

        [Fact]
        public async Task RootIntroPage_IsPublic_Returns200WithoutRedirect_AndHasSeoMetadata()
        {
            using var client = _factory.CreateClient(new WebApplicationFactoryClientOptions
            {
                AllowAutoRedirect = false,
                BaseAddress = new Uri("https://seo.example.test")
            });

            using var response = await client.GetAsync("/");
            var html = await response.Content.ReadAsStringAsync();

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Contains("text/html", response.Content.Headers.ContentType?.MediaType);
            Assert.Contains("<title data-i18n=\"intro.page_title\">Wordfox ", WebUtility.HtmlDecode(html));
            Assert.Contains("<link rel=\"canonical\" href=\"https://seo.example.test/\"", html);
            Assert.Contains("<meta name=\"robots\" content=\"index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1\"", html);
            Assert.Contains("<meta name=\"description\"", html);
            Assert.Contains("<meta name=\"application-name\" content=\"Wordfox\"", html);
            Assert.Contains("<head prefix=\"og: https://ogp.me/ns#\">", html);
            Assert.Contains("<meta property=\"og:type\" content=\"website\"", html);
            Assert.Contains("<meta property=\"og:site_name\" content=\"Wordfox\"", html);
            Assert.Contains("<meta property=\"og:locale\" content=\"vi_VN\"", html);
            Assert.Contains("<meta property=\"og:locale:alternate\" content=\"en_US\"", html);
            Assert.Contains("<meta property=\"og:url\" content=\"https://seo.example.test/\"", html);
            Assert.Contains("<meta property=\"og:image\" content=\"https://seo.example.test/images/og/wordfox-intro.png\"", html);
            Assert.Contains("<meta property=\"og:image:secure_url\" content=\"https://seo.example.test/images/og/wordfox-intro.png\"", html);
            Assert.Contains("<meta property=\"og:image:type\" content=\"image/png\"", html);
            Assert.Contains("<meta property=\"og:image:width\" content=\"1200\"", html);
            Assert.Contains("<meta property=\"og:image:height\" content=\"630\"", html);
            Assert.Contains("data-i18n-content=\"intro.og_image_alt\"", html);
            Assert.Contains("<meta name=\"twitter:card\" content=\"summary_large_image\"", html);
            Assert.Contains("<meta name=\"twitter:url\" content=\"https://seo.example.test/\"", html);
            Assert.Contains("<meta name=\"twitter:image\" content=\"https://seo.example.test/images/og/wordfox-intro.png\"", html);
            Assert.Contains("<script type=\"application/ld+json\">", html);
            Assert.Contains("\"@context\":\"https://schema.org\"", html);
            Assert.Contains("\"@type\":\"WebSite\"", html);
            Assert.Contains("\"@type\":\"WebApplication\"", html);
            Assert.Contains("\"@type\":\"FAQPage\"", html);
            Assert.Contains("class=\"intro-steps\"", html);
            Assert.Contains("class=\"intro-topics\"", html);
            Assert.Contains("class=\"intro-faq\"", html);
            Assert.Contains("href=\"/Account/Signup\"", html);
            Assert.Contains("href=\"/Account/Login\"", html);
            Assert.Contains("href=\"/Account/Terms\"", html);
            Assert.DoesNotContain("auth-guard", html);
            Assert.DoesNotContain("href=\"/Index\"", html);
            Assert.DoesNotContain("href=\"/Lesson/", html);

            // Authenticated dashboard remains reachable at /Index.
            using var dashboardResponse = await client.GetAsync("/Index");
            var dashboardHtml = await dashboardResponse.Content.ReadAsStringAsync();
            Assert.Equal(HttpStatusCode.OK, dashboardResponse.StatusCode);
            Assert.Contains("auth-guard", dashboardHtml);
            Assert.Contains("data-dashboard-state", dashboardHtml);
        }

        [Fact]
        public async Task TermsPage_IsPublic_AndHasSeoMetadataAndStructuredData()
        {
            using var client = _factory.CreateClient(new WebApplicationFactoryClientOptions
            {
                AllowAutoRedirect = false,
                BaseAddress = new Uri("https://seo.example.test")
            });

            using var response = await client.GetAsync("/Account/Terms");
            var html = await response.Content.ReadAsStringAsync();

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Contains("text/html", response.Content.Headers.ContentType?.MediaType);
            Assert.Contains("<link rel=\"canonical\" href=\"https://seo.example.test/Account/Terms\"", html);
            Assert.Contains("<meta name=\"robots\" content=\"index, follow, max-snippet:-1\"", html);
            Assert.Contains("<meta name=\"description\"", html);
            Assert.Contains("<head prefix=\"og: https://ogp.me/ns#\">", html);
            Assert.Contains("<meta property=\"og:type\" content=\"website\"", html);
            Assert.Contains("<meta property=\"og:site_name\" content=\"Wordfox\"", html);
            Assert.Contains("<meta property=\"og:locale\" content=\"vi_VN\"", html);
            Assert.Contains("<meta property=\"og:locale:alternate\" content=\"en_US\"", html);
            Assert.Contains("<meta property=\"og:url\" content=\"https://seo.example.test/Account/Terms\"", html);
            Assert.Contains("data-i18n-content=\"terms.page_title\"", html);
            Assert.Contains("<meta property=\"og:image\" content=\"https://seo.example.test/images/og/wordfox-terms.png\"", html);
            Assert.Contains("<meta property=\"og:image:secure_url\" content=\"https://seo.example.test/images/og/wordfox-terms.png\"", html);
            Assert.Contains("<meta property=\"og:image:type\" content=\"image/png\"", html);
            Assert.Contains("<meta property=\"og:image:width\" content=\"1200\"", html);
            Assert.Contains("<meta property=\"og:image:height\" content=\"630\"", html);
            Assert.Contains("data-i18n-content=\"terms.og_image_alt\"", html);
            Assert.Contains("<meta name=\"twitter:card\" content=\"summary_large_image\"", html);
            Assert.Contains("<meta name=\"twitter:url\" content=\"https://seo.example.test/Account/Terms\"", html);
            Assert.Contains("<meta name=\"twitter:image\" content=\"https://seo.example.test/images/og/wordfox-terms.png\"", html);
            Assert.Contains("<script type=\"application/ld+json\">", html);
            Assert.Contains("\"@type\":\"WebPage\"", html);
            Assert.Contains("\"@type\":\"BreadcrumbList\"", html);
            Assert.Contains("href=\"/\"", html);
            Assert.DoesNotContain("auth-guard", html);
        }

        [Theory]
        [InlineData("/images/og/wordfox-intro.png")]
        [InlineData("/images/og/wordfox-terms.png")]
        public async Task OpenGraphImages_AreServedAs1200x630Png(string path)
        {
            using var client = _factory.CreateClient();
            using var response = await client.GetAsync(path);
            var bytes = await response.Content.ReadAsByteArrayAsync();

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal("image/png", response.Content.Headers.ContentType?.MediaType);
            Assert.True(bytes.Length > 24);
            // PNG signature + IHDR width/height (big-endian at offsets 16 and 20).
            Assert.Equal([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], bytes[..8]);
            var width = System.Buffers.Binary.BinaryPrimitives.ReadInt32BigEndian(bytes.AsSpan(16, 4));
            var height = System.Buffers.Binary.BinaryPrimitives.ReadInt32BigEndian(bytes.AsSpan(20, 4));
            Assert.Equal(1200, width);
            Assert.Equal(630, height);
        }

        [Fact]
        public async Task GoogleVerificationFile_IsServedAtSiteRoot_WithExactContent()
        {
            using var client = _factory.CreateClient();
            using var response = await client.GetAsync("/google17f8615d33fd0d2f.html");
            var body = await response.Content.ReadAsStringAsync();

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Contains("text/html", response.Content.Headers.ContentType?.MediaType);
            Assert.Equal("google-site-verification: google17f8615d33fd0d2f.html", body);
        }

        [Fact]
        public async Task Sitemap_UsesRequestHost_AndIncludesOnlyPublicPages()
        {
            using var client = _factory.CreateClient();
            client.BaseAddress = new Uri("https://seo.example.test");

            using var response = await client.GetAsync("/sitemap.xml");
            var body = await response.Content.ReadAsStringAsync();

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Contains("application/xml", response.Content.Headers.ContentType?.MediaType);
            Assert.StartsWith("<?xml version=\"1.0\" encoding=\"utf-8\"?>", body);
            Assert.Equal("public, max-age=3600", response.Headers.CacheControl?.ToString());
            Assert.Contains("Host", response.Headers.Vary);

            var xml = XDocument.Parse(body);
            XNamespace ns = "http://www.sitemaps.org/schemas/sitemap/0.9";
            var locations = xml.Descendants(ns + "loc").Select(node => node.Value).ToArray();

            Assert.Equal(
                ["https://seo.example.test/", "https://seo.example.test/Account/Terms"],
                locations);
            Assert.DoesNotContain(locations, location => location.Contains("/Lesson/", StringComparison.OrdinalIgnoreCase));
            Assert.DoesNotContain(locations, location => location.Contains("azurewebsites.net", StringComparison.OrdinalIgnoreCase));

            using var headRequest = new HttpRequestMessage(HttpMethod.Head, "/sitemap.xml");
            using var headResponse = await client.SendAsync(headRequest);
            Assert.Equal(HttpStatusCode.OK, headResponse.StatusCode);
            Assert.Contains("application/xml", headResponse.Content.Headers.ContentType?.MediaType);
        }

        [Fact]
        public async Task StaticSitemap_MatchesDynamicSitemapRoutesAndOrder()
        {
            var env = _factory.Services.GetRequiredService<IWebHostEnvironment>();
            var staticSitemapPath = Path.Combine(env.ContentRootPath, "wwwroot", "sitemap.xml");
            Assert.True(File.Exists(staticSitemapPath), $"Expected static sitemap at {staticSitemapPath}");

            using var client = _factory.CreateClient();
            client.BaseAddress = new Uri("https://seo.example.test");
            using var response = await client.GetAsync("/sitemap.xml");
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);

            XNamespace ns = "http://www.sitemaps.org/schemas/sitemap/0.9";
            var dynamicPaths = XDocument.Parse(await response.Content.ReadAsStringAsync())
                .Descendants(ns + "loc")
                .Select(node => new Uri(node.Value).AbsolutePath)
                .ToArray();
            var staticPaths = XDocument.Load(staticSitemapPath)
                .Descendants(ns + "loc")
                .Select(node => new Uri(node.Value).AbsolutePath)
                .ToArray();

            Assert.Equal(dynamicPaths, staticPaths);
        }

        [Fact]
        public async Task Robots_UsesRequestHost_DisallowsPrivateAppAndLessons_AndDeclaresSitemap()
        {
            using var client = _factory.CreateClient();
            client.BaseAddress = new Uri("https://seo.example.test");

            using var response = await client.GetAsync("/robots.txt");
            var robots = await response.Content.ReadAsStringAsync();

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Contains("text/plain", response.Content.Headers.ContentType?.MediaType);
            Assert.Equal("public, max-age=3600", response.Headers.CacheControl?.ToString());
            Assert.Contains("Host", response.Headers.Vary);

            var expectedDisallows = new[]
            {
                "/Index",
                "/Study",
                "/Lesson",
                "/Flashcard",
                "/Result",
                "/PracticeTest",
                "/TrialTest",
                "/Ranking",
                "/CreateQuiz",
                "/Account/Profile",
                "/Account/Login",
                "/Account/Signup",
                "/Account/Authentication",
                "/Account/ForgetPassword",
                "/Account/ResetPassword",
                "/LessonDetail",
                "/api/",
                "/health"
            };

            foreach (var path in expectedDisallows)
            {
                Assert.Contains($"Disallow: {path}", robots);
            }

            Assert.Contains("Allow: /", robots);
            Assert.DoesNotContain("Disallow: /Account/Terms", robots);
            Assert.DoesNotContain("Disallow: /Account/\n", robots);
            Assert.Contains("Sitemap: https://seo.example.test/sitemap.xml", robots);
            Assert.DoesNotContain("azurewebsites.net", robots, StringComparison.OrdinalIgnoreCase);

            // RFC 9309: a blank line terminates a User-agent group, so directives must stay contiguous until Sitemap:.
            var lines = robots.TrimEnd('\n').Split('\n');
            var userAgentIndex = Array.IndexOf(lines, "User-agent: *");
            var sitemapIndex = Array.FindIndex(lines, line => line.StartsWith("Sitemap:", StringComparison.OrdinalIgnoreCase));
            Assert.True(userAgentIndex >= 0 && sitemapIndex > userAgentIndex);
            var groupLines = lines[(userAgentIndex + 1)..sitemapIndex];
            Assert.Equal(string.Empty, groupLines[^1]);
            Assert.DoesNotContain(groupLines[..^1], string.IsNullOrWhiteSpace);

            using var headRequest = new HttpRequestMessage(HttpMethod.Head, "/robots.txt");
            using var headResponse = await client.SendAsync(headRequest);
            Assert.Equal(HttpStatusCode.OK, headResponse.StatusCode);
            Assert.Contains("text/plain", headResponse.Content.Headers.ContentType?.MediaType);
        }
    }
}
