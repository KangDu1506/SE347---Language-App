using System.Xml.Linq;
using Microsoft.EntityFrameworkCore;
using SE347.Auth;
using SE347.Data;
using SE347.Endpoints;
using SE347.Services;

var builder = WebApplication.CreateBuilder(args);

// `dotnet run -- validate-lessons`: kiểm tra JSON bài học + lộ trình trong Storage/LessonTemplate theo schema rồi thoát (không chạy web).
if (args.Contains("validate-lessons"))
{
    var validator = new LessonTemplateValidator(Path.Combine(builder.Environment.ContentRootPath, "Storage", "LessonTemplate"));
    var errors = validator.ValidateAll();
    foreach (var error in errors)
    {
        Console.Error.WriteLine(error);
    }

    Console.WriteLine(errors.Count == 0
        ? $"OK: {validator.LessonFolders().Count()} bài học, {validator.LearningPathFolders().Count()} lộ trình hợp lệ."
        : $"Có {errors.Count} lỗi dữ liệu bài học.");
    Environment.ExitCode = errors.Count == 0 ? 0 : 1;
    return;
}

builder.WebHost.ConfigureKestrel(options => options.AddServerHeader = false);

// Kết nối Supabase 
var connectionString = builder.Configuration.GetConnectionString("Supabase");
builder.Services.AddDbContext<ApplicationDbContext>(options =>
    options.UseNpgsql(connectionString));

// Bypass chỉ dùng được khi app chạy Development và được bật tường minh trong local secrets.
var localAuthBypassEnabled = builder.Environment.IsDevelopment()
    && builder.Configuration.GetValue<bool>("LocalAuthBypass:Enabled");
if (localAuthBypassEnabled)
{
    if (!Guid.TryParse(builder.Configuration["LocalAuthBypass:UserId"], out var localUserId))
    {
        throw new InvalidOperationException("LocalAuthBypass:UserId phải là GUID của một profile local.");
    }

    builder.Services
        .AddAuthentication(options =>
        {
            options.DefaultAuthenticateScheme = LocalDevelopmentAuthHandler.SchemeName;
            options.DefaultChallengeScheme = LocalDevelopmentAuthHandler.SchemeName;
        })
        .AddScheme<LocalDevelopmentAuthOptions, LocalDevelopmentAuthHandler>(
            LocalDevelopmentAuthHandler.SchemeName,
            options => options.UserId = localUserId);
    builder.Services.AddAuthorization();
}
else
{
    // Xác thực JWT của Supabase cho /api/* (Auth/)
    builder.Services.AddSupabaseJwtAuth(builder.Configuration);
}

// Services nghiệp vụ (Services/)
builder.Services.AddScoped<IUserProfileInitializer, UserProfileInitializer>();
builder.Services.AddScoped<IUserService, UserService>();
builder.Services.AddHttpClient<IAuthService, AuthService>();
builder.Services.AddHttpClient<IAvatarStorage, SupabaseAvatarStorage>(client => client.Timeout = TimeSpan.FromSeconds(30));
// Gradium TTS cho bài Speaking (S3-17): Gradium:ApiKey đặt qua User Secrets / biến môi trường Gradium__ApiKey
builder.Services.Configure<GradiumOptions>(builder.Configuration.GetSection(GradiumOptions.Section));
builder.Services.AddHttpClient<IGradiumTtsService, GradiumTtsService>();
builder.Services.AddSpeakingRateLimit(builder.Configuration);
builder.Services.AddScoped<IMyProfileService, MyProfileService>();
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<IUiTextLocalizer, JsonUiTextLocalizer>();
builder.Services.AddSingleton<ILessonService, LessonService>();
builder.Services.AddSingleton<ILessonLookup, FileLessonLookup>();
builder.Services.AddScoped<IProgressService, ProgressService>();
builder.Services.AddScoped<ILessonAccessService, LessonAccessService>();
builder.Services.AddScoped<ILearningPathService, LearningPathService>();
builder.Services.AddScoped<ILearningResultService, LearningResultService>();
builder.Services.AddScoped<IStandaloneQuizService, StandaloneQuizService>();
builder.Services.AddScoped<IQuizAuthoringService, QuizAuthoringService>();
builder.Services.AddScoped<IRankingService, RankingService>();

// CORS chỉ dùng khi dev: frontend chạy ở origin khác (Live Server, Vite) gọi /api/*.
// Production phục vụ trang và API cùng origin nên không bật. Danh sách origin: Cors:DevOrigins.
const string DevCorsPolicy = "DevFrontend";
var devOrigins = builder.Configuration.GetSection("Cors:DevOrigins").Get<string[]>() ?? [];
builder.Services.AddCors(options => options.AddPolicy(DevCorsPolicy, policy =>
    policy.WithOrigins(devOrigins).AllowAnyHeader().AllowAnyMethod()));

// 1. Kích hoạt tính năng đọc và render file .cshtml (SSR)
builder.Services.AddRazorPages();

// Lỗi chưa bắt ở /api/* trả JSON ProblemDetails (status, title, traceId) thay vì body rỗng
builder.Services.AddProblemDetails();

var app = builder.Build();

if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler();
}

app.Use(async (context, next) =>
{
    var headers = context.Response.Headers;
    headers["X-Content-Type-Options"] = "nosniff";
    headers["X-Frame-Options"] = "DENY";
    headers["Referrer-Policy"] = "strict-origin-when-cross-origin";

    if (!app.Environment.IsDevelopment())
    {
        headers["Strict-Transport-Security"] = "max-age=31536000";
    }

    await next();
});

app.UseRouting();

// Đặt sau UseRouting, trước UseAuthentication: preflight OPTIONS được trả lời trước khi xác thực JWT
if (app.Environment.IsDevelopment())
{
    app.UseCors(DevCorsPolicy);
}

app.UseAuthentication();
app.UseAuthorization();
// Sau xác thực: giới hạn số request theo user id (POST /api/speaking/tts)
app.UseRateLimiter();

app.Use(async (context, next) =>
{
    var path = context.Request.Path.Value?.TrimEnd('/');
    var isLoginPage = string.Equals(path, "/account/login", StringComparison.OrdinalIgnoreCase);
    var isSignupPage = string.Equals(path, "/account/signup", StringComparison.OrdinalIgnoreCase);
    var isForgotPasswordPage = string.Equals(path, "/account/forgetpassword", StringComparison.OrdinalIgnoreCase);
    var isAuthenticationPage = string.Equals(path, "/account/authentication", StringComparison.OrdinalIgnoreCase);

    if (context.Request.Method is "POST" or "GET")
    {
        var hasForgotPasswordData = context.Request.Query.ContainsKey("email");
        var hasAuthenticationData = context.Request.Query.ContainsKey("code");
        var hasFormData = context.Request.Method == "POST" && context.Request.HasFormContentType;

        // Đăng nhập/đăng ký chỉ nhận dữ liệu qua POST (body), không đọc mật khẩu từ query string để tránh lộ trên URL.
        if (isLoginPage && hasFormData)
        {
            context.Response.Redirect("/Account/Authentication?mode=login", permanent: false, preserveMethod: false);
            return;
        }

        if (isSignupPage && hasFormData)
        {
            context.Response.Redirect("/Account/Authentication?mode=signup", permanent: false, preserveMethod: false);
            return;
        }

        if (isForgotPasswordPage && (hasForgotPasswordData || hasFormData))
        {
            context.Response.Redirect("/Account/Authentication?mode=forgot", permanent: false, preserveMethod: false);
            return;
        }

        if (isAuthenticationPage && (hasAuthenticationData || hasFormData))
        {
            var mode = context.Request.Query["mode"].ToString();
            var code = context.Request.Query["code"].ToString();

            context.Response.Redirect("/Account/Login", permanent: false, preserveMethod: false);
            return;
        }
    }

    var isDashboardEntry = string.Equals(path, string.Empty, StringComparison.OrdinalIgnoreCase)
        || string.Equals(path, "/index", StringComparison.OrdinalIgnoreCase)
        || string.Equals(path, "/index.cshtml", StringComparison.OrdinalIgnoreCase);

    if (isDashboardEntry && path == string.Empty)
    {
        context.Response.Redirect("/Index");
        return;
    }

    await next();
});

// 2. Phục vụ file tĩnh trong wwwroot (CSS, JS, hình ảnh), được nén gzip/brotli và gắn ETag lúc build
app.MapStaticAssets();

// 3. Tự động ánh xạ đường dẫn URL tới các file trong thư mục Pages
app.MapRazorPages()
    .WithStaticAssets();

// 4. Endpoint JSON /api/* cho frontend Vue 3 (Endpoints/)
app.MapUserEndpoints();
app.MapAuthEndpoints();
app.MapProgressEndpoints();
app.MapLessonEndpoints();
app.MapLearningPathEndpoints();
app.MapQuizEndpoints();
app.MapSpeakingEndpoints();
app.MapRankingEndpoints();
app.MapHealthEndpoints();

// robots.txt và sitemap.xml luôn phản ánh host hiện tại, không bị khóa vào hostname môi trường deploy.
app.MapGet("/sitemap.xml", (HttpContext context, ILessonService lessons) =>
{
    XNamespace sitemapNamespace = "http://www.sitemaps.org/schemas/sitemap/0.9";
    var baseUrl = $"{context.Request.Scheme}://{context.Request.Host}";
    var urls = new List<string>
    {
        baseUrl,
        $"{baseUrl}/Account/Terms"
    };

    // Lesson detail pages render their content before the client-side auth guard runs.
    // Include every lesson loaded by LessonService, so new lessons enter the sitemap automatically.
    urls.AddRange(lessons.GetAll().Select(lesson => $"{baseUrl}/Lesson/{Uri.EscapeDataString(lesson.LessonId)}"));

    var document = new XDocument(
        new XDeclaration("1.0", "UTF-8", null),
        new XElement(sitemapNamespace + "urlset",
            urls.Select(url => new XElement(sitemapNamespace + "url", new XElement(sitemapNamespace + "loc", url)))));

    return Results.Content(document.ToString(), "application/xml; charset=utf-8");
}).AllowAnonymous();

app.MapGet("/robots.txt", (HttpContext context) =>
{
    var baseUrl = $"{context.Request.Scheme}://{context.Request.Host}";
    var robots = string.Join('\n',
        "User-agent: *",
        "Allow: /",
        "Disallow: /Index",
        "Disallow: /Study",
        "Disallow: /TrialTest",
        "Disallow: /Ranking",
        "Disallow: /CreateQuiz",
        "Disallow: /Account/Profile",
        "Disallow: /Account/Login",
        "Disallow: /Account/Signup",
        "Disallow: /Account/Authentication",
        "Disallow: /Account/ForgetPassword",
        "Disallow: /Account/ResetPassword",
        "Disallow: /api/",
        $"Sitemap: {baseUrl}/sitemap.xml",
        string.Empty);

    return Results.Text(robots, "text/plain; charset=utf-8");
}).AllowAnonymous();

// Kích hoạt Server chạy
app.Run();

// Cho tests/SE347.Tests dùng WebApplicationFactory<Program>
public partial class Program { }
