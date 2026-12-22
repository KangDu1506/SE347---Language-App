using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using SE347.Services;

namespace SE347.Tests
{
    /// <summary>Gradium giả lập: ghi lại request, trả audio hoặc lỗi theo cấu hình.</summary>
    public class FakeGradiumHandler : HttpMessageHandler
    {
        public ConcurrentQueue<(HttpRequestMessage Request, string Body)> Requests { get; } = new();

        public HttpStatusCode Status { get; set; } = HttpStatusCode.OK;

        /// <summary>Trả 200 nhưng body là JSON lỗi thay vì audio.</summary>
        public bool NonAudio { get; set; }

        /// <summary>Gửi header 200 rồi treo khi đọc body (quá Gradium:TimeoutSeconds).</summary>
        public bool StallBody { get; set; }

        public static readonly byte[] Audio = [0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Requests.Enqueue((request, await request.Content!.ReadAsStringAsync(cancellationToken)));
            if (Status != HttpStatusCode.OK)
            {
                return new HttpResponseMessage(Status) { Content = new StringContent("error from server 1008: API key is revoked or expired") };
            }

            if (NonAudio)
            {
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(new { type = "error", message = "secret upstream detail" }) };
            }

            HttpContent content = StallBody ? new StreamContent(new StallingStream()) : new ByteArrayContent(Audio);
            content.Headers.ContentType = new("audio/wav");
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = content };
        }

        /// <summary>Stream không bao giờ trả dữ liệu cho tới khi bị hủy.</summary>
        private sealed class StallingStream : Stream
        {
            public override bool CanRead => true;
            public override bool CanSeek => false;
            public override bool CanWrite => false;
            public override long Length => throw new NotSupportedException();
            public override long Position { get => 0; set => throw new NotSupportedException(); }
            public override void Flush() { }
            public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
            public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
            public override void SetLength(long value) => throw new NotSupportedException();
            public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

            public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
            {
                await Task.Delay(Timeout.Infinite, cancellationToken);
                return 0;
            }

            public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) =>
                ReadAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();
        }
    }

    public class SpeakingApiFactory : LessonApiFactory
    {
        public const string ApiKey = "test-gradium-key-should-never-leak";

        public FakeGradiumHandler Gradium { get; } = new();

        protected virtual string? ConfiguredApiKey => ApiKey;

        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            base.ConfigureWebHost(builder);
            builder.UseSetting("Gradium:ApiKey", ConfiguredApiKey ?? string.Empty);
            builder.UseSetting("Gradium:VoiceId", "voice-default");
            builder.UseSetting("Gradium:AllowedVoiceIds:0", "voice-extra");
            builder.UseSetting("Gradium:RequestsPerMinute", "3");
            builder.UseSetting("Gradium:TimeoutSeconds", "1");
            builder.ConfigureTestServices(services =>
                services.AddHttpClient<IGradiumTtsService, GradiumTtsService>().ConfigurePrimaryHttpMessageHandler(() => Gradium));
        }
    }

    public class UnconfiguredSpeakingApiFactory : SpeakingApiFactory
    {
        protected override string? ConfiguredApiKey => null;
    }

    public class FallbackEnvSpeakingApiFactory : SpeakingApiFactory
    {
        protected override string? ConfiguredApiKey => null;

        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            base.ConfigureWebHost(builder);
            builder.UseSetting("Gradium_Voice_Key", ApiKey);
        }
    }

    /// <summary>S3-17: POST /api/speaking/tts đọc lại replyText bằng Gradium, key của web không lộ ra client.</summary>
    public class SpeakingEndpointsTests : IClassFixture<SpeakingApiFactory>, IClassFixture<UnconfiguredSpeakingApiFactory>
    {
        private readonly SpeakingApiFactory _factory;
        private readonly UnconfiguredSpeakingApiFactory _unconfigured;

        public SpeakingEndpointsTests(SpeakingApiFactory factory, UnconfiguredSpeakingApiFactory unconfigured)
        {
            _factory = factory;
            _unconfigured = unconfigured;
        }

        private static async Task<string?> CodeAsync(HttpResponseMessage response) =>
            (await response.Content.ReadFromJsonAsync<JsonElement>()).TryGetProperty("code", out var code) ? code.GetString() : null;

        [Fact]
        public async Task Tts_ReturnsGradiumAudio_AndSendsKeyOnlyToGradium()
        {
            _factory.Gradium.Status = HttpStatusCode.OK;
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var response = await client.PostAsJsonAsync("/api/speaking/tts", new { text = "  Nice to meet you too!  ", lessonId = "simple-greetings-1" });

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal("audio/wav", response.Content.Headers.ContentType?.MediaType);
            Assert.Equal(FakeGradiumHandler.Audio, await response.Content.ReadAsByteArrayAsync());
            Assert.Equal("no-store", response.Headers.CacheControl?.ToString());
            Assert.DoesNotContain(response.Headers, h => h.Value.Any(v => v.Contains(SpeakingApiFactory.ApiKey)));

            var (request, body) = _factory.Gradium.Requests.Last();
            Assert.Equal(HttpMethod.Post, request.Method);
            Assert.Equal("https://api.gradium.ai/api/post/speech/tts", request.RequestUri!.ToString());
            Assert.Equal(SpeakingApiFactory.ApiKey, request.Headers.GetValues("x-api-key").Single());
            var json = JsonDocument.Parse(body).RootElement;
            Assert.Equal("Nice to meet you too!", json.GetProperty("text").GetString());
            Assert.Equal("voice-default", json.GetProperty("voice_id").GetString());
            Assert.Equal("wav", json.GetProperty("output_format").GetString());
            Assert.True(json.GetProperty("only_audio").GetBoolean());
        }

        [Fact]
        public async Task Tts_AllowedVoice_IsForwarded_UnknownVoiceRejected()
        {
            _factory.Gradium.Status = HttpStatusCode.OK;
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var ok = await client.PostAsJsonAsync("/api/speaking/tts", new { text = "Hello", voice = "voice-extra" });
            var bad = await client.PostAsJsonAsync("/api/speaking/tts", new { text = "Hello", voice = "someone-else" });

            Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
            Assert.Equal("voice-extra", JsonDocument.Parse(_factory.Gradium.Requests.Last().Body).RootElement.GetProperty("voice_id").GetString());
            Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
            Assert.Equal("invalid_voice", await CodeAsync(bad));
        }

        [Theory]
        [InlineData("")]
        [InlineData("   ")]
        [InlineData(null)]
        public async Task Tts_EmptyText_Returns400(string? text)
        {
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var response = await client.PostAsJsonAsync("/api/speaking/tts", new { text });

            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            Assert.Equal("invalid_text", await CodeAsync(response));
        }

        [Fact]
        public async Task Tts_TooLongText_Returns400_WithoutCallingGradium()
        {
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());
            var before = _factory.Gradium.Requests.Count;

            var response = await client.PostAsJsonAsync("/api/speaking/tts", new { text = new string('a', IGradiumTtsService.MaxTextLength + 1) });

            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            Assert.Equal(before, _factory.Gradium.Requests.Count);
        }

        [Fact]
        public async Task Tts_GradiumError_Returns502_WithoutLeakingUpstreamMessage()
        {
            _factory.Gradium.Status = HttpStatusCode.InternalServerError;
            try
            {
                var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

                var response = await client.PostAsJsonAsync("/api/speaking/tts", new { text = "Hello" });

                Assert.Equal(HttpStatusCode.BadGateway, response.StatusCode);
                Assert.Equal("tts_upstream_error", await CodeAsync(response));
                Assert.DoesNotContain("API key", await response.Content.ReadAsStringAsync());
            }
            finally
            {
                _factory.Gradium.Status = HttpStatusCode.OK;
            }
        }

        [Fact]
        public async Task Tts_Gradium200ButNotAudio_Returns502_WithoutPassingBodyThrough()
        {
            _factory.Gradium.NonAudio = true;
            try
            {
                var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

                var response = await client.PostAsJsonAsync("/api/speaking/tts", new { text = "Hello" });

                Assert.Equal(HttpStatusCode.BadGateway, response.StatusCode);
                Assert.Equal("tts_upstream_error", await CodeAsync(response));
                Assert.DoesNotContain("secret upstream detail", await response.Content.ReadAsStringAsync());
            }
            finally
            {
                _factory.Gradium.NonAudio = false;
            }
        }

        [Fact]
        public async Task Tts_GradiumStallsAfterHeaders_Returns502WithinTimeout()
        {
            _factory.Gradium.StallBody = true;
            try
            {
                var client = _factory.CreateClientFor(await _factory.CreateUserAsync());
                var watch = System.Diagnostics.Stopwatch.StartNew();

                var response = await client.PostAsJsonAsync("/api/speaking/tts", new { text = "Hello" });

                Assert.Equal(HttpStatusCode.BadGateway, response.StatusCode);
                Assert.Equal("tts_upstream_error", await CodeAsync(response));
                Assert.True(watch.Elapsed < TimeSpan.FromSeconds(10), $"took {watch.Elapsed}");
            }
            finally
            {
                _factory.Gradium.StallBody = false;
            }
        }

        [Fact]
        public async Task Tts_NotConfigured_Returns503_ForFrontendFallback()
        {
            var client = _unconfigured.CreateClientFor(await _unconfigured.CreateUserAsync());

            var response = await client.PostAsJsonAsync("/api/speaking/tts", new { text = "Hello" });

            Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
            Assert.Equal("tts_not_configured", await CodeAsync(response));
            Assert.Empty(_unconfigured.Gradium.Requests);
        }

        [Fact]
        public async Task Tts_UsesGradiumVoiceKeyFallback_WhenGradiumApiKeyUnset()
        {
            await using var fallback = new FallbackEnvSpeakingApiFactory();
            var client = fallback.CreateClientFor(await fallback.CreateUserAsync());

            var response = await client.PostAsJsonAsync("/api/speaking/tts", new { text = "Hello fallback" });

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal(SpeakingApiFactory.ApiKey, fallback.Gradium.Requests.Last().Request.Headers.GetValues("x-api-key").Single());
        }

        [Fact]
        public async Task Tts_RateLimitedPerUser()
        {
            _factory.Gradium.Status = HttpStatusCode.OK;
            var heavy = _factory.CreateClientFor(await _factory.CreateUserAsync());
            var other = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var statuses = new List<HttpStatusCode>();
            for (var i = 0; i < 4; i++)
            {
                statuses.Add((await heavy.PostAsJsonAsync("/api/speaking/tts", new { text = "Hello" })).StatusCode);
            }

            Assert.Equal([HttpStatusCode.OK, HttpStatusCode.OK, HttpStatusCode.OK, (HttpStatusCode)429], statuses);
            var limited = await heavy.PostAsJsonAsync("/api/speaking/tts", new { text = "Hello" });
            Assert.Equal("tts_rate_limited", await CodeAsync(limited));
            Assert.True(limited.Headers.RetryAfter is not null || limited.Headers.Contains("Retry-After"));
            // User khác không bị ảnh hưởng
            Assert.Equal(HttpStatusCode.OK, (await other.PostAsJsonAsync("/api/speaking/tts", new { text = "Hello" })).StatusCode);
        }

        [Fact]
        public async Task Tts_RequiresLogin_AndActiveProfile()
        {
            var anonymous = _factory.CreateClientFor(null);
            var blocked = _factory.CreateClientFor(await _factory.CreateUserAsync("blocked"));

            Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.PostAsJsonAsync("/api/speaking/tts", new { text = "Hello" })).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await blocked.PostAsJsonAsync("/api/speaking/tts", new { text = "Hello" })).StatusCode);
        }
    }
}
