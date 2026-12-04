using System.Net.Http.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Options;

namespace SE347.Services
{
    /// <summary>
    /// Cấu hình Gradium TTS (section "Gradium" trong appsettings.json).
    /// ApiKey KHÔNG đặt trong appsettings.json: dùng User Secrets khi dev
    /// (dotnet user-secrets set "Gradium:ApiKey" "...") hoặc biến môi trường Gradium__ApiKey trên server.
    /// </summary>
    public class GradiumOptions
    {
        public const string Section = "Gradium";

        /// <summary>REST endpoint sinh audio một lần (POST).</summary>
        public string Endpoint { get; set; } = "https://api.gradium.ai/api/post/speech/tts";

        public string? ApiKey { get; set; }

        /// <summary>Giọng mặc định.</summary>
        public string VoiceId { get; set; } = "YTpq7expH9539ERJ";

        /// <summary>Các giọng client được chọn (ngoài VoiceId); giọng khác bị từ chối để không bị dùng tràn lan.</summary>
        public List<string> AllowedVoiceIds { get; set; } = [];

        /// <summary>wav (audio/wav) hoặc opus (audio/ogg).</summary>
        public string OutputFormat { get; set; } = "wav";

        /// <summary>Số request TTS tối đa mỗi user mỗi phút (bảo vệ quota của web).</summary>
        public int RequestsPerMinute { get; set; } = 20;

        public int TimeoutSeconds { get; set; } = 30;

        public bool IsConfigured => !string.IsNullOrWhiteSpace(ApiKey) && !string.IsNullOrWhiteSpace(Endpoint);

        public IEnumerable<string> Voices => AllowedVoiceIds.Prepend(VoiceId).Where(v => !string.IsNullOrWhiteSpace(v)).Distinct(StringComparer.Ordinal);
    }

    public enum GradiumTtsError
    {
        None,
        /// <summary>Server chưa cấu hình Gradium:ApiKey (503: frontend đọc bằng Web Speech API).</summary>
        NotConfigured,
        /// <summary>Gradium lỗi / quá thời gian (502: frontend fallback).</summary>
        Upstream,
    }

    /// <summary>Audio trả về: stream đọc thẳng từ Gradium (không đọc hết vào bộ nhớ); người gọi dispose.</summary>
    public sealed class GradiumAudio : IAsyncDisposable
    {
        private readonly HttpResponseMessage _response;

        public GradiumAudio(HttpResponseMessage response, Stream stream, string contentType)
        {
            _response = response;
            Stream = stream;
            ContentType = contentType;
        }

        public Stream Stream { get; }

        public string ContentType { get; }

        public async ValueTask DisposeAsync()
        {
            await Stream.DisposeAsync();
            _response.Dispose();
        }
    }

    public record GradiumTtsResult(GradiumAudio? Audio, GradiumTtsError Error);

    /// <summary>
    /// Đọc lại đoạn text phản hồi (replyText) do Gemini sinh ra bằng giọng Gradium (S3-17).
    /// API key của web chỉ nằm ở server, không bao giờ gửi xuống trình duyệt.
    /// </summary>
    public interface IGradiumTtsService
    {
        /// <summary>Độ dài text tối đa (ký tự) cho mỗi lần đọc.</summary>
        public const int MaxTextLength = 1000;

        bool IsConfigured { get; }

        /// <summary>voiceId null = giọng mặc định; phải nằm trong danh sách giọng cho phép (kiểm ở endpoint).</summary>
        bool IsAllowedVoice(string? voiceId);

        Task<GradiumTtsResult> SynthesizeAsync(string text, string? voiceId, CancellationToken cancellationToken = default);
    }

    public class GradiumTtsService : IGradiumTtsService
    {
        private readonly HttpClient _http;
        private readonly GradiumOptions _options;
        private readonly ILogger<GradiumTtsService> _logger;

        public GradiumTtsService(HttpClient http, IOptions<GradiumOptions> options, ILogger<GradiumTtsService> logger)
        {
            _http = http;
            _options = options.Value;
            _logger = logger;
        }

        public bool IsConfigured => _options.IsConfigured;

        public bool IsAllowedVoice(string? voiceId) =>
            string.IsNullOrWhiteSpace(voiceId) || _options.Voices.Contains(voiceId.Trim(), StringComparer.Ordinal);

        public async Task<GradiumTtsResult> SynthesizeAsync(string text, string? voiceId, CancellationToken cancellationToken = default)
        {
            if (!_options.IsConfigured)
            {
                return new GradiumTtsResult(null, GradiumTtsError.NotConfigured);
            }

            using var request = new HttpRequestMessage(HttpMethod.Post, _options.Endpoint)
            {
                Content = JsonContent.Create(new GradiumTtsRequest(
                    text,
                    string.IsNullOrWhiteSpace(voiceId) ? _options.VoiceId : voiceId.Trim(),
                    _options.OutputFormat,
                    OnlyAudio: true)),
            };
            request.Headers.Add("x-api-key", _options.ApiKey);

            HttpResponseMessage? response = null;
            try
            {
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                timeout.CancelAfter(TimeSpan.FromSeconds(_options.TimeoutSeconds));
                response = await _http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);

                if (!response.IsSuccessStatusCode)
                {
                    // Gradium trả lỗi dạng text ("error from server 1008: API key is revoked or expired"); chỉ ghi log, không trả cho client
                    var body = await response.Content.ReadAsStringAsync(cancellationToken);
                    _logger.LogWarning("Gradium TTS lỗi {Status}: {Body}", (int)response.StatusCode, body.Length > 300 ? body[..300] : body);
                    response.Dispose();
                    return new GradiumTtsResult(null, GradiumTtsError.Upstream);
                }

                var contentType = response.Content.Headers.ContentType?.MediaType is { } media && media.StartsWith("audio/", StringComparison.Ordinal)
                    ? media
                    : _options.OutputFormat == "opus" ? "audio/ogg" : "audio/wav";
                var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
                return new GradiumTtsResult(new GradiumAudio(response, stream, contentType), GradiumTtsError.None);
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !cancellationToken.IsCancellationRequested)
            {
                _logger.LogWarning(ex, "Không gọi được Gradium TTS.");
                response?.Dispose();
                return new GradiumTtsResult(null, GradiumTtsError.Upstream);
            }
        }

        private sealed record GradiumTtsRequest(
            [property: JsonPropertyName("text")] string Text,
            [property: JsonPropertyName("voice_id")] string VoiceId,
            [property: JsonPropertyName("output_format")] string OutputFormat,
            [property: JsonPropertyName("only_audio")] bool OnlyAudio);
    }
}
