using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using SE347.Data;
using SE347.DTOs.Users;
using SE347.Services;

namespace SE347.Tests
{
    public class AiApiKeyEndpointsTests
    {
        private static readonly string ValidTestKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));

        private sealed class ConfiguredFactory : LessonApiFactory
        {
            private readonly string _encryptionKey;

            public ConfiguredFactory(string encryptionKey) => _encryptionKey = encryptionKey;

            protected override void ConfigureWebHost(IWebHostBuilder builder)
            {
                base.ConfigureWebHost(builder);
                builder.ConfigureAppConfiguration((_, config) =>
                {
                    config.AddInMemoryCollection(new Dictionary<string, string?>
                    {
                        ["AiApiKeys:EncryptionKey"] = _encryptionKey,
                    });
                });
            }
        }

        [Fact]
        public void Protector_RoundTripsAndEnforcesAadAndIntegrity()
        {
            var protector = new AiApiKeyProtector(Options.Create(new AiApiKeyOptions { EncryptionKey = ValidTestKey }));
            var userId = Guid.NewGuid();
            const string secret = "sk-test-secret-value-12345";

            Assert.True(protector.IsConfigured);

            var encrypted = protector.Encrypt(userId, "openai", secret);
            Assert.StartsWith("v1:", encrypted);
            Assert.DoesNotContain(secret, encrypted);
            Assert.Equal(secret, protector.Decrypt(userId, "openai", encrypted));

            Assert.Throws<AiApiKeyEncryptionException>(() => protector.Decrypt(Guid.NewGuid(), "openai", encrypted));
            Assert.Throws<AiApiKeyEncryptionException>(() => protector.Decrypt(userId, "gemini", encrypted));

            var parts = encrypted.Split(':');
            var rawCipher = Convert.FromBase64String(parts[3]);
            rawCipher[0] ^= 0xFF;
            parts[3] = Convert.ToBase64String(rawCipher);
            Assert.Throws<AiApiKeyEncryptionException>(() => protector.Decrypt(userId, "openai", string.Join(':', parts)));
        }

        [Theory]
        [InlineData("")]
        [InlineData("not-base64!!!")]
        [InlineData("c2hvcnQ=")] // "short" (5 bytes != 32 bytes)
        public void Protector_MarksUnconfiguredWhenKeyInvalid(string rawKey)
        {
            var protector = new AiApiKeyProtector(Options.Create(new AiApiKeyOptions { EncryptionKey = rawKey }));
            Assert.False(protector.IsConfigured);
            Assert.Throws<AiApiKeyEncryptionException>(() => protector.Encrypt(Guid.NewGuid(), "openai", "sk-123"));
        }

        [Fact]
        public async Task AiApiKeys_Returns503_WhenEncryptionKeyMissing()
        {
            await using var factory = new ConfiguredFactory("");
            var userId = await factory.CreateUserAsync();
            using var client = factory.CreateClientFor(userId);

            using var response = await client.GetAsync("/api/users/me/ai-keys");
            Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);

            using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            Assert.Equal("ai_keys_encryption_not_configured", doc.RootElement.GetProperty("code").GetString());
        }

        [Fact]
        public async Task AiApiKeys_RequiresAuth_AndActiveProfile()
        {
            await using var factory = new ConfiguredFactory(ValidTestKey);
            using var anonClient = factory.CreateClientFor(null);
            using var anonResp = await anonClient.GetAsync("/api/users/me/ai-keys");
            Assert.Equal(HttpStatusCode.Unauthorized, anonResp.StatusCode);

            var suspendedUserId = await factory.CreateUserAsync(status: "suspended");
            using var suspendedClient = factory.CreateClientFor(suspendedUserId);
            using var suspendedResp = await suspendedClient.GetAsync("/api/users/me/ai-keys");
            Assert.Equal(HttpStatusCode.Forbidden, suspendedResp.StatusCode);
        }

        [Fact]
        public async Task AiApiKeys_FullCrud_EncryptsAtRest_IsolatesUsers_AndManagesSelection()
        {
            await using var factory = new ConfiguredFactory(ValidTestKey);
            var userA = await factory.CreateUserAsync();
            var userB = await factory.CreateUserAsync();
            using var clientA = factory.CreateClientFor(userA);
            using var clientB = factory.CreateClientFor(userB);

            // Empty initial read with Cache-Control: no-store
            using (var getEmpty = await clientA.GetAsync("/api/users/me/ai-keys"))
            {
                Assert.Equal(HttpStatusCode.OK, getEmpty.StatusCode);
                Assert.True(getEmpty.Headers.CacheControl?.NoStore);
                var initial = await getEmpty.Content.ReadFromJsonAsync<AiApiKeysStateDto>();
                Assert.NotNull(initial);
                Assert.Empty(initial.Entries);
                Assert.Equal(string.Empty, initial.SelectedProvider);
            }

            // CREATE (POST) Gemini
            var geminiModels = new[]
            {
                new AiModelOptionDto("models/gemini-2.5-flash", "Gemini 2.5 Flash"),
                new AiModelOptionDto("models/gemini-2.5-pro", "Gemini 2.5 Pro"),
            };
            using (var createResp = await clientA.PostAsJsonAsync("/api/users/me/ai-keys",
                new CreateAiApiKeyRequest("gemini", "AIza-secret-gemini-key", geminiModels)))
            {
                Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);
                var created = await createResp.Content.ReadFromJsonAsync<AiApiKeysStateDto>();
                Assert.NotNull(created);
                Assert.Single(created.Entries);
                Assert.Equal("gemini", created.SelectedProvider);
                Assert.Equal("models/gemini-2.5-flash", created.SelectedModel);
            }

            // Verify ciphertext in DB (never plaintext)
            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
                var row = db.UserAiApiKeys.Single(k => k.UserId == userA && k.Provider == "gemini");
                Assert.StartsWith("v1:", row.ApiKeyEncrypted);
                Assert.DoesNotContain("AIza-secret-gemini-key", row.ApiKeyEncrypted);
            }

            // Duplicate POST returns 409 Conflict
            using (var dupResp = await clientA.PostAsJsonAsync("/api/users/me/ai-keys",
                new CreateAiApiKeyRequest("gemini", "AIza-other-key", geminiModels)))
            {
                Assert.Equal(HttpStatusCode.Conflict, dupResp.StatusCode);
            }

            // User isolation: user B sees nothing and cannot read/delete user A's key
            using (var getB = await clientB.GetAsync("/api/users/me/ai-keys"))
            {
                var stateB = await getB.Content.ReadFromJsonAsync<AiApiKeysStateDto>();
                Assert.NotNull(stateB);
                Assert.Empty(stateB.Entries);
            }
            using (var getBOne = await clientB.GetAsync("/api/users/me/ai-keys/gemini"))
            {
                Assert.Equal(HttpStatusCode.NotFound, getBOne.StatusCode);
            }
            using (var delB = await clientB.DeleteAsync("/api/users/me/ai-keys/gemini"))
            {
                Assert.Equal(HttpStatusCode.NotFound, delB.StatusCode);
            }

            // UPSERT (PUT) OpenAI — selection should stay on Gemini
            var openaiModels = new[] { new AiModelOptionDto("gpt-5-mini", "gpt-5-mini") };
            using (var putOpenAi = await clientA.PutAsJsonAsync("/api/users/me/ai-keys/openai",
                new UpsertAiApiKeyRequest("sk-openai-secret-key", openaiModels)))
            {
                Assert.Equal(HttpStatusCode.OK, putOpenAi.StatusCode);
                var state = await putOpenAi.Content.ReadFromJsonAsync<AiApiKeysStateDto>();
                Assert.NotNull(state);
                Assert.Equal(2, state.Entries.Count);
                Assert.Equal("gemini", state.SelectedProvider);
            }

            // PATCH selection to OpenAI
            using (var patchInvalid = await clientA.PatchAsJsonAsync("/api/users/me/ai-keys/selection",
                new SelectAiModelRequest("openai", "nonexistent-model")))
            {
                Assert.Equal(HttpStatusCode.BadRequest, patchInvalid.StatusCode);
            }
            using (var patchValid = await clientA.PatchAsJsonAsync("/api/users/me/ai-keys/selection",
                new SelectAiModelRequest("openai", "gpt-5-mini")))
            {
                Assert.Equal(HttpStatusCode.OK, patchValid.StatusCode);
                var state = await patchValid.Content.ReadFromJsonAsync<AiApiKeysStateDto>();
                Assert.NotNull(state);
                Assert.Equal("openai", state.SelectedProvider);
                Assert.Equal("gpt-5-mini", state.SelectedModel);
            }

            // READ single provider
            using (var getOne = await clientA.GetAsync("/api/users/me/ai-keys/openai"))
            {
                Assert.Equal(HttpStatusCode.OK, getOne.StatusCode);
                var detail = await getOne.Content.ReadFromJsonAsync<AiApiKeyDetailDto>();
                Assert.NotNull(detail);
                Assert.Equal("sk-openai-secret-key", detail.ApiKey);
                Assert.True(detail.IsSelected);
                Assert.Equal("gpt-5-mini", detail.SelectedModelId);
            }

            // DELETE selected provider (openai) -> falls back to gemini
            using (var delOpenAi = await clientA.DeleteAsync("/api/users/me/ai-keys/openai"))
            {
                Assert.Equal(HttpStatusCode.OK, delOpenAi.StatusCode);
                var state = await delOpenAi.Content.ReadFromJsonAsync<AiApiKeysStateDto>();
                Assert.NotNull(state);
                Assert.Single(state.Entries);
                Assert.Equal("gemini", state.SelectedProvider);
                Assert.Equal("models/gemini-2.5-flash", state.SelectedModel);
            }

            // Invalid provider returns 400
            using (var badProvider = await clientA.GetAsync("/api/users/me/ai-keys/unknown"))
            {
                Assert.Equal(HttpStatusCode.BadRequest, badProvider.StatusCode);
            }
        }
    }
}
