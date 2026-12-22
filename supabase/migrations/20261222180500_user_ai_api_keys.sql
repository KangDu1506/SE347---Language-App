-- =====================================================================
-- Lưu trữ AI API key (BYOK) của người dùng trong DB (mã hóa AES-256-GCM ở backend).
--
--   * Mỗi user tối đa 1 khóa cho mỗi nhà cung cấp (openai, gemini, anthropic).
--   * Cột api_key_encrypted lưu ciphertext dạng:
--       v1:<nonce_b64>:<tag_b64>:<ciphertext_b64>
--     với AAD = "<user_id>:<provider>" (khóa mã hóa: AiApiKeys__EncryptionKey).
--     KHÔNG lưu API key plaintext trong DB.
--   * Chỉ backend C# (role postgres) đọc/ghi qua /api/users/me/ai-keys:
--     bật RLS và thu hồi toàn bộ quyền từ anon / authenticated / public.
--   * Partial unique index uq_user_ai_api_keys_selected bảo đảm mỗi user
--     chỉ có tối đa 1 provider/model đang được chọn.
--
-- Chạy sau 20261204090000_grant_service_role_catalog_sync.sql trong SQL Editor
-- hoặc `supabase db push`.
-- Hoàn tác: supabase/undo/undo-20261222180500_user_ai_api_keys.sql
--
-- Tham khảo câu query CRUD (dành cho role postgres / backend với tham số $1..$n):
--
--   -- CREATE / UPSERT
--   insert into public.user_ai_api_keys
--     (user_id, provider, api_key_encrypted, models, is_selected, selected_model_id)
--   values
--     ($1, $2, $3, $4::jsonb, $5, $6)
--   on conflict (user_id, provider) do update set
--     api_key_encrypted = excluded.api_key_encrypted,
--     models            = excluded.models,
--     is_selected       = excluded.is_selected,
--     selected_model_id = excluded.selected_model_id,
--     updated_at        = statement_timestamp()
--   returning user_id, provider, api_key_encrypted, models, is_selected, selected_model_id, created_at, updated_at;
--
--   -- READ (all for user)
--   select user_id, provider, api_key_encrypted, models, is_selected, selected_model_id, created_at, updated_at
--   from public.user_ai_api_keys
--   where user_id = $1
--   order by created_at asc, provider asc;
--
--   -- READ (single provider)
--   select user_id, provider, api_key_encrypted, models, is_selected, selected_model_id, created_at, updated_at
--   from public.user_ai_api_keys
--   where user_id = $1 and provider = $2;
--
--   -- UPDATE (key + models)
--   update public.user_ai_api_keys
--   set api_key_encrypted = $3,
--       models            = $4::jsonb,
--       updated_at        = statement_timestamp()
--   where user_id = $1 and provider = $2
--   returning user_id, provider, models, is_selected, selected_model_id, updated_at;
--
--   -- UPDATE (selected provider/model - run in one transaction; clear old before setting new
--   -- so the partial unique index uq_user_ai_api_keys_selected is never violated mid-statement)
--   begin;
--   update public.user_ai_api_keys
--   set is_selected       = false,
--       selected_model_id = null,
--       updated_at        = statement_timestamp()
--   where user_id = $1 and is_selected and provider <> $2;
--
--   update public.user_ai_api_keys
--   set is_selected       = true,
--       selected_model_id = $3,
--       updated_at        = statement_timestamp()
--   where user_id = $1 and provider = $2;
--   commit;
--
--   -- DELETE
--   delete from public.user_ai_api_keys
--   where user_id = $1 and provider = $2
--   returning provider, is_selected;
-- =====================================================================

begin;

create table public.user_ai_api_keys (
  user_id            uuid         not null references public.profiles (id) on delete cascade,
  provider           varchar(32)  not null,
  api_key_encrypted  text         not null,
  models             jsonb        not null default '[]'::jsonb,
  is_selected        boolean      not null default false,
  selected_model_id  varchar(160),
  created_at         timestamptz  not null default now(),
  updated_at         timestamptz  not null default now(),

  primary key (user_id, provider),

  constraint ck_user_ai_api_keys_provider
    check (provider in ('openai', 'gemini', 'anthropic')),

  constraint ck_user_ai_api_keys_encrypted
    check (api_key_encrypted = btrim(api_key_encrypted) and char_length(api_key_encrypted) > 0),

  constraint ck_user_ai_api_keys_models
    check (jsonb_typeof(models) = 'array' and jsonb_array_length(models) <= 5),

  constraint ck_user_ai_api_keys_selected_pair
    check (is_selected = (selected_model_id is not null)),

  constraint ck_user_ai_api_keys_selected_model
    check (
      selected_model_id is null
      or (selected_model_id = btrim(selected_model_id) and char_length(selected_model_id) between 1 and 160)
    ),

  constraint ck_user_ai_api_keys_timestamps
    check (updated_at >= created_at)
);

-- Tối đa 1 provider/model đang được chọn cho mỗi user.
create unique index if not exists uq_user_ai_api_keys_selected
  on public.user_ai_api_keys (user_id)
  where is_selected;

drop trigger if exists trg_user_ai_api_keys_updated_at on public.user_ai_api_keys;
create trigger trg_user_ai_api_keys_updated_at
before update on public.user_ai_api_keys
for each row execute function public.set_updated_at();

comment on table  public.user_ai_api_keys is 'AI API key (BYOK) của người dùng, mã hóa AES-256-GCM bởi backend C#; không cấp quyền cho client Data API.';
comment on column public.user_ai_api_keys.api_key_encrypted is 'Ciphertext định dạng v1:<nonce_b64>:<tag_b64>:<ciphertext_b64> với AAD = user_id:provider.';
comment on column public.user_ai_api_keys.models is 'Danh sách tối đa 5 model phổ biến: [{ "id": "...", "label": "..." }].';

-- ---------------------------------------------------------------------
-- RLS + khóa toàn bộ truy cập từ Supabase Data API (anon / authenticated).
-- Chỉ backend C# (role postgres) truy cập bảng này qua /api/users/me/ai-keys.
-- ---------------------------------------------------------------------
alter table public.user_ai_api_keys enable row level security;

revoke all on public.user_ai_api_keys from public, anon, authenticated;

commit;
