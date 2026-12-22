using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;

namespace SE347.Services
{
    public sealed class AiApiKeyOptions
    {
        public const string Section = "AiApiKeys";

        /// <summary>Base64 của khóa đối xứng 32 byte (AES-256-GCM).</summary>
        public string EncryptionKey { get; set; } = string.Empty;
    }

    public sealed class AiApiKeyEncryptionException : Exception
    {
        public AiApiKeyEncryptionException(string message, Exception? innerException = null)
            : base(message, innerException)
        {
        }
    }

    public interface IAiApiKeyProtector
    {
        bool IsConfigured { get; }

        string Encrypt(Guid userId, string provider, string plaintext);

        string Decrypt(Guid userId, string provider, string ciphertext);
    }

    /// <summary>
    /// Mã hóa / giải mã API key của người dùng bằng AES-256-GCM.
    /// Định dạng lưu DB: v1:&lt;nonce_b64&gt;:&lt;tag_b64&gt;:&lt;ciphertext_b64&gt;
    /// AAD = "&lt;userId&gt;:&lt;provider&gt;" để chống tráo ciphertext giữa user hoặc giữa provider.
    /// </summary>
    public sealed class AiApiKeyProtector : IAiApiKeyProtector
    {
        private const string VersionPrefix = "v1";
        private const int KeySizeBytes = 32;
        private const int NonceSizeBytes = 12;
        private const int TagSizeBytes = 16;

        private readonly byte[]? _key;

        public AiApiKeyProtector(IOptions<AiApiKeyOptions> options)
        {
            var rawKey = options.Value.EncryptionKey?.Trim();
            if (!string.IsNullOrEmpty(rawKey))
            {
                try
                {
                    var decoded = Convert.FromBase64String(rawKey);
                    if (decoded.Length == KeySizeBytes)
                    {
                        _key = decoded;
                    }
                    else
                    {
                        CryptographicOperations.ZeroMemory(decoded);
                    }
                }
                catch (FormatException)
                {
                    _key = null;
                }
            }
        }

        public bool IsConfigured => _key is not null;

        public string Encrypt(Guid userId, string provider, string plaintext)
        {
            if (_key is null)
            {
                throw new AiApiKeyEncryptionException("Chưa cấu hình khóa mã hóa AiApiKeys:EncryptionKey (32 byte Base64).");
            }

            var plaintextBytes = Encoding.UTF8.GetBytes(plaintext);
            var nonce = new byte[NonceSizeBytes];
            var tag = new byte[TagSizeBytes];
            var ciphertext = new byte[plaintextBytes.Length];
            var aad = BuildAad(userId, provider);

            try
            {
                RandomNumberGenerator.Fill(nonce);
                using var aes = new AesGcm(_key, TagSizeBytes);
                aes.Encrypt(nonce, plaintextBytes, ciphertext, tag, aad);

                return $"{VersionPrefix}:{Convert.ToBase64String(nonce)}:{Convert.ToBase64String(tag)}:{Convert.ToBase64String(ciphertext)}";
            }
            finally
            {
                CryptographicOperations.ZeroMemory(plaintextBytes);
            }
        }

        public string Decrypt(Guid userId, string provider, string ciphertext)
        {
            if (_key is null)
            {
                throw new AiApiKeyEncryptionException("Chưa cấu hình khóa mã hóa AiApiKeys:EncryptionKey (32 byte Base64).");
            }

            var parts = ciphertext.Split(':');
            if (parts.Length != 4 || !string.Equals(parts[0], VersionPrefix, StringComparison.Ordinal))
            {
                throw new AiApiKeyEncryptionException("Định dạng dữ liệu API key đã mã hóa không hợp lệ.");
            }

            byte[] nonce;
            byte[] tag;
            byte[] encryptedBytes;
            try
            {
                nonce = Convert.FromBase64String(parts[1]);
                tag = Convert.FromBase64String(parts[2]);
                encryptedBytes = Convert.FromBase64String(parts[3]);
            }
            catch (FormatException ex)
            {
                throw new AiApiKeyEncryptionException("Không đọc được Base64 của API key đã mã hóa.", ex);
            }

            if (nonce.Length != NonceSizeBytes || tag.Length != TagSizeBytes)
            {
                throw new AiApiKeyEncryptionException("Kích thước nonce/tag của API key đã mã hóa không hợp lệ.");
            }

            var plaintextBytes = new byte[encryptedBytes.Length];
            var aad = BuildAad(userId, provider);

            try
            {
                using var aes = new AesGcm(_key, TagSizeBytes);
                aes.Decrypt(nonce, encryptedBytes, tag, plaintextBytes, aad);
                return Encoding.UTF8.GetString(plaintextBytes);
            }
            catch (CryptographicException ex)
            {
                throw new AiApiKeyEncryptionException("Không giải mã được API key. Kiểm tra khóa AiApiKeys:EncryptionKey.", ex);
            }
            finally
            {
                CryptographicOperations.ZeroMemory(plaintextBytes);
            }
        }

        private static byte[] BuildAad(Guid userId, string provider) =>
            Encoding.UTF8.GetBytes($"{userId:D}:{provider}");
    }
}
