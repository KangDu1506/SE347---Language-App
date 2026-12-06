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

    /// <summary>Audio đã đọc trọn từ Gradium (đã kiểm content-type audio/*).</summary>
    public sealed record GradiumAudio(byte[] Content, string ContentType);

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

            // Timeout bao cả lúc chờ header LẪN lúc đọc body: Gradium treo giữa chừng vẫn thành 502 (frontend fallback),
            // không gửi 200 dở dang cho client. Đọc trọn audio (≤ 1000 ký tự giọng đọc) trước khi trả.
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(Math.Max(1, _options.TimeoutSeconds)));
            try
            {
                using var response = await _http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
                var media = response.Content.Headers.ContentType?.MediaType;

                if (!response.IsSuccessStatusCode || media is null || !media.StartsWith("audio/", StringComparison.OrdinalIgnoreCase))
                {
                    // Gradium báo lỗi bằng text ("error from server 1008: ..."), kể cả khi trả 200 không phải audio: chỉ ghi log
                    var body = await ReadLimitedAsync(response.Content, MaxErrorBytes, timeout.Token);
                    var preview = body is null ? "(quá dài)" : System.Text.Encoding.UTF8.GetString(body);
                    _logger.LogWarning("Gradium TTS lỗi {Status} {Media}: {Body}", (int)response.StatusCode, media,
                        preview.Length > 300 ? preview[..300] : preview);
                    return new GradiumTtsResult(null, GradiumTtsError.Upstream);
                }

                var audio = await ReadLimitedAsync(response.Content, MaxAudioBytes, timeout.Token);
                if (audio is null || audio.Length == 0)
                {
                    _logger.LogWarning("Gradium TTS trả audio rỗng hoặc quá {Max} byte.", MaxAudioBytes);
                    return new GradiumTtsResult(null, GradiumTtsError.Upstream);
                }

                return new GradiumTtsResult(new GradiumAudio(audio, media), GradiumTtsError.None);
            }
            catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException && !cancellationToken.IsCancellationRequested)
            {
                _logger.LogWarning(ex, "Không gọi được Gradium TTS (lỗi mạng hoặc quá {Timeout} giây).", _options.TimeoutSeconds);
                return new GradiumTtsResult(null, GradiumTtsError.Upstream);
            }
        }

        /// <summary>~1000 ký tự giọng đọc wav 48 kHz 16-bit mono ≈ 6 MB; chặn ở 16 MB.</summary>
        private const int MaxAudioBytes = 16 * 1024 * 1024;
        private const int MaxErrorBytes = 8 * 1024;

        /// <summary>Đọc body tối đa maxBytes; null nếu dài hơn.</summary>
        private static async Task<byte[]?> ReadLimitedAsync(HttpContent content, int maxBytes, CancellationToken cancellationToken)
        {
            await using var stream = await content.ReadAsStreamAsync(cancellationToken);
            using var buffer = new MemoryStream();
            var chunk = new byte[81920];
            int read;
            while ((read = await stream.ReadAsync(chunk, cancellationToken)) > 0)
            {
                if (buffer.Length + read > maxBytes)
                {
                    return null;
                }

                buffer.Write(chunk, 0, read);
            }

            return buffer.ToArray();
        }

        private sealed record GradiumTtsRequest(
            [property: JsonPropertyName("text")] string Text,
            [property: JsonPropertyName("voice_id")] string VoiceId,
            [property: JsonPropertyName("output_format")] string OutputFormat,
            [property: JsonPropertyName("only_audio")] bool OnlyAudio);
    }
}
