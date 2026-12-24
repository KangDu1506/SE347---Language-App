using System.Net;
using Microsoft.Extensions.DependencyInjection;
using SE347.Services;

namespace SE347.Tests
{
    public class UiLocalizationTests : IClassFixture<LessonApiFactory>
    {
        private readonly LessonApiFactory _factory;

        public UiLocalizationTests(LessonApiFactory factory) => _factory = factory;

        [Fact]
        public async Task RazorPages_DefaultToVietnamese_WithoutLanguageCookie()
        {
            using var client = _factory.CreateClient();
            using var response = await client.GetAsync("/Account/Login");

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var html = await response.Content.ReadAsStringAsync();

            Assert.Contains("<html lang=\"vi\">", html);
            Assert.Contains("<meta name=\"i18n-version\"", html);
            var decoded = WebUtility.HtmlDecode(html);
            Assert.Contains("<title data-i18n=\"ui.sign_in\" data-i18n-suffix=\" · Wordfox\">Đăng nhập · Wordfox</title>", decoded);
            Assert.Contains("data-i18n=\"ui.welcome_back\"", html);
        }

        [Fact]
        public async Task RazorPages_RenderEnglishDirectly_WhenLanguageCookieIsEn()
        {
            using var client = _factory.CreateClient();

            using var loginRequest = new HttpRequestMessage(HttpMethod.Get, "/Account/Login");
            loginRequest.Headers.Add("Cookie", "se347.language=en");
            using var loginResponse = await client.SendAsync(loginRequest);

            Assert.Equal(HttpStatusCode.OK, loginResponse.StatusCode);
            var loginHtml = await loginResponse.Content.ReadAsStringAsync();

            Assert.Contains("<html lang=\"en\">", loginHtml);
            Assert.Contains("<title data-i18n=\"ui.sign_in\" data-i18n-suffix=\" · Wordfox\">Sign in · Wordfox</title>", WebUtility.HtmlDecode(loginHtml));
            Assert.Contains("Welcome back", loginHtml);
            Assert.Contains("Sign in", loginHtml);
            Assert.Contains("Remember me", loginHtml);
            Assert.Contains("data-i18n=\"ui.sign_in\"", loginHtml);

            using var rankingRequest = new HttpRequestMessage(HttpMethod.Get, "/Ranking");
            rankingRequest.Headers.Add("Cookie", "se347.language=en");
            using var rankingResponse = await client.SendAsync(rankingRequest);

            Assert.Equal(HttpStatusCode.OK, rankingResponse.StatusCode);
            var rankingHtml = await rankingResponse.Content.ReadAsStringAsync();

            Assert.Contains("<html lang=\"en\">", rankingHtml);
            Assert.Contains("<title data-i18n=\"ui.leaderboard\" data-i18n-suffix=\" · Wordfox\">Leaderboard · Wordfox</title>", WebUtility.HtmlDecode(rankingHtml));
            Assert.Contains("Leaderboard", rankingHtml);
            Assert.Contains("This week", rankingHtml);
            Assert.Contains("Appearance", rankingHtml);
            Assert.Contains("API Keys", rankingHtml);
            Assert.Contains("Terms of use", rankingHtml);
            Assert.Contains("data-i18n=\"ui.this_week\"", rankingHtml);

            using var introRequest = new HttpRequestMessage(HttpMethod.Get, "/");
            introRequest.Headers.Add("Cookie", "se347.language=en");
            using var introResponse = await client.SendAsync(introRequest);

            Assert.Equal(HttpStatusCode.OK, introResponse.StatusCode);
            var introHtml = await introResponse.Content.ReadAsStringAsync();

            Assert.Contains("<html lang=\"en\">", introHtml);
            Assert.Contains("Wordfox", introHtml);
            Assert.Contains("Learn English with Wordfox,", introHtml);
            Assert.Contains("Start learning free", introHtml);
            Assert.Contains("What is Wordfox and is it free?", introHtml);

            using var termsRequest = new HttpRequestMessage(HttpMethod.Get, "/Account/Terms");
            termsRequest.Headers.Add("Cookie", "se347.language=en");
            using var termsResponse = await client.SendAsync(termsRequest);

            Assert.Equal(HttpStatusCode.OK, termsResponse.StatusCode);
            var termsHtml = await termsResponse.Content.ReadAsStringAsync();

            Assert.Contains("<html lang=\"en\">", termsHtml);
            Assert.Contains("Terms of use for the Wordfox English learning platform", termsHtml);
            Assert.Contains("Privacy", termsHtml);
            Assert.Contains("Back to Wordfox Home", termsHtml);

            using var indexRequest = new HttpRequestMessage(HttpMethod.Get, "/Index");
            indexRequest.Headers.Add("Cookie", "se347.language=en");
            using var indexResponse = await client.SendAsync(indexRequest);

            Assert.Equal(HttpStatusCode.OK, indexResponse.StatusCode);
            var indexHtml = await indexResponse.Content.ReadAsStringAsync();

            Assert.Contains("Open Settings", indexHtml);
            Assert.Contains("No API key", indexHtml);
            Assert.Contains("href=\"/Chat\"", indexHtml);
            Assert.DoesNotContain("data-chat-dock-toggle", indexHtml);
            Assert.DoesNotContain("chat-widget__settings-trigger", indexHtml);

            using var chatRequest = new HttpRequestMessage(HttpMethod.Get, "/Chat");
            chatRequest.Headers.Add("Cookie", "se347.language=en");
            using var chatResponse = await client.SendAsync(chatRequest);

            Assert.Equal(HttpStatusCode.OK, chatResponse.StatusCode);
            var chatHtml = WebUtility.HtmlDecode(await chatResponse.Content.ReadAsStringAsync());

            Assert.Contains("<html lang=\"en\">", chatHtml);
            Assert.Contains("Foxy Tutor · Wordfox", chatHtml);
            Assert.Contains("data-chat-page=\"true\"", chatHtml);
            Assert.DoesNotContain("data-chat-dock-toggle", chatHtml);

            using var trialRequest = new HttpRequestMessage(HttpMethod.Get, "/PracticeTest");
            trialRequest.Headers.Add("Cookie", "se347.language=en");
            using var trialResponse = await client.SendAsync(trialRequest);

            Assert.Equal(HttpStatusCode.OK, trialResponse.StatusCode);
            var trialHtml = await trialResponse.Content.ReadAsStringAsync();

            Assert.Contains("Practice test · Wordfox", System.Net.WebUtility.HtmlDecode(trialHtml));
            Assert.Contains("href=\"/PracticeTest\"", trialHtml);
            Assert.Contains("Test library", trialHtml);
            Assert.Contains("Official", trialHtml);
            Assert.Contains("Community", trialHtml);
            Assert.Contains("Create a test", trialHtml);
            Assert.Contains("All categories", trialHtml);

            using var guideRequest = new HttpRequestMessage(HttpMethod.Get, "/ApiKeyGuide");
            guideRequest.Headers.Add("Cookie", "se347.language=en");
            using var guideResponse = await client.SendAsync(guideRequest);

            Assert.Equal(HttpStatusCode.OK, guideResponse.StatusCode);
            var guideHtml = WebUtility.HtmlDecode(await guideResponse.Content.ReadAsStringAsync());

            Assert.Contains("<html lang=\"en\">", guideHtml);
            Assert.Contains("API Key & Quota Guide · Wordfox", guideHtml);
            Assert.Contains("How to get API Keys & check Tokens / Quota", guideHtml);
            Assert.Contains("Check Token Usage", guideHtml);
            Assert.Contains("Full guide →", guideHtml);

            using var noRedirectClient = _factory.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions
            {
                AllowAutoRedirect = false
            });
            using var legacyRedirect = await noRedirectClient.GetAsync("/TrialTest?tab=community");
            Assert.Equal(HttpStatusCode.Redirect, legacyRedirect.StatusCode);
            Assert.Equal("/PracticeTest?tab=community", legacyRedirect.Headers.Location?.OriginalString);
        }

        [Fact]
        public void Localizer_ProvidesVersionHash_AndTranslatesKeys()
        {
            var localizer = _factory.Services.GetRequiredService<IUiTextLocalizer>();

            Assert.False(string.IsNullOrWhiteSpace(localizer.Version));
            Assert.Equal(12, localizer.Version.Length);
            Assert.Equal("Sign in", localizer.Translate("en", "ui.sign_in"));
            Assert.Equal("Đăng nhập", localizer.Translate("vi", "ui.sign_in"));
            Assert.Null(localizer.Translate("en", "nonexistent.key.xyz"));
        }
    }
}
