using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace SE347.Models
{
    /// <summary>
    /// public.user_ai_api_keys: API key (BYOK) của người dùng đã mã hóa AES-256-GCM ở backend.
    /// Quản lý bởi supabase/migrations/20261222180500_user_ai_api_keys.sql.
    /// </summary>
    [Table("user_ai_api_keys")]
    public class UserAiApiKey
    {
        public static readonly string[] AllowedProviders = ["openai", "gemini", "anthropic"];
        public const int MaxModelsPerProvider = 5;
        public const int MaxModelIdLength = 160;
        public const int MaxModelLabelLength = 200;
        public const int MaxApiKeyLength = 512;

        [Column("user_id")]
        public Guid UserId { get; set; }

        [Required]
        [MaxLength(32)]
        [Column("provider")]
        public string Provider { get; set; } = string.Empty;

        [Required]
        [Column("api_key_encrypted")]
        public string ApiKeyEncrypted { get; set; } = string.Empty;

        /// <summary>jsonb: mảng tối đa 5 phần tử [{ "id": "...", "label": "..." }].</summary>
        [Required]
        [Column("models")]
        public string ModelsJson { get; set; } = "[]";

        [Column("is_selected")]
        public bool IsSelected { get; set; }

        [MaxLength(MaxModelIdLength)]
        [Column("selected_model_id")]
        public string? SelectedModelId { get; set; }

        [Column("created_at")]
        public DateTimeOffset CreatedAt { get; set; }

        [Column("updated_at")]
        public DateTimeOffset UpdatedAt { get; set; }

        [ForeignKey(nameof(UserId))]
        public Profile Profile { get; set; } = null!;
    }
}
