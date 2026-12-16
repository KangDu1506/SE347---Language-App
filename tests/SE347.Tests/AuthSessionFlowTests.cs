using System.Net;

namespace SE347.Tests
{
    public class AuthSessionFlowTests : IClassFixture<LessonApiFactory>
    {
        private readonly LessonApiFactory _factory;

        public AuthSessionFlowTests(LessonApiFactory factory) => _factory = factory;

        [Theory]
        [InlineData("/Account/Login")]
        [InlineData("/Account/Signup")]
        [InlineData("/Account/ForgetPassword")]
        [InlineData("/Account/Authentication")]
        [InlineData("/Account/ResetPassword")]
        public async Task GuestAuthPages_IncludeSupabaseClientAndGuestRedirectInOrder(string route)
        {
            using var client = _factory.CreateClient();
            using var response = await client.GetAsync(route);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var html = await response.Content.ReadAsStringAsync();

            var supabaseIndex = html.IndexOf("supabase-client", StringComparison.Ordinal);
            var redirectIndex = html.IndexOf("guest-auth-redirect", StringComparison.Ordinal);

            Assert.True(supabaseIndex >= 0, $"Expected supabase-client script on {route}");
            Assert.True(redirectIndex > supabaseIndex, $"Expected guest-auth-redirect after supabase-client on {route}");
        }

        [Fact]
        public async Task IntroAndTermsPages_HaveExpectedSessionScriptsAndControls()
        {
            using var client = _factory.CreateClient();

            using var introResponse = await client.GetAsync("/");
            Assert.Equal(HttpStatusCode.OK, introResponse.StatusCode);
            var introHtml = await introResponse.Content.ReadAsStringAsync();
            Assert.Contains("intro-session", introHtml);
            Assert.DoesNotContain("intro-redirect", introHtml);
            Assert.DoesNotContain("guest-auth-redirect", introHtml);
            Assert.DoesNotContain("supabase-client", introHtml);
            Assert.Contains("data-intro-guest", introHtml);
            Assert.Contains("data-intro-auth", introHtml);
            Assert.Contains("intro.cta_dashboard", introHtml);
            Assert.DoesNotContain("href=\"/Index\"", introHtml);

            using var termsResponse = await client.GetAsync("/Account/Terms");
            Assert.Equal(HttpStatusCode.OK, termsResponse.StatusCode);
            var termsHtml = await termsResponse.Content.ReadAsStringAsync();
            Assert.DoesNotContain("guest-auth-redirect", termsHtml);
            Assert.DoesNotContain("intro-session", termsHtml);
            Assert.DoesNotContain("intro-redirect", termsHtml);
        }
    }
}
