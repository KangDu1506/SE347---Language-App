using System.Net;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Html;
using Microsoft.AspNetCore.Mvc.Rendering;
using Microsoft.AspNetCore.Mvc.ViewFeatures;
using Microsoft.AspNetCore.Razor.TagHelpers;
using SE347.Services;

namespace SE347.TagHelpers
{
    /// <summary>
    /// Gán thuộc tính lang trên thẻ &lt;html&gt; theo cookie ngôn ngữ ngay lúc SSR.
    /// </summary>
    [HtmlTargetElement("html")]
    public sealed class HtmlLangTagHelper : TagHelper
    {
        private readonly IUiTextLocalizer _localizer;

        public HtmlLangTagHelper(IUiTextLocalizer localizer) => _localizer = localizer;

        [ViewContext]
        [HtmlAttributeNotBound]
        public ViewContext? ViewContext { get; set; }

        public override void Process(TagHelperContext context, TagHelperOutput output)
        {
            var locale = _localizer.ResolveLocale(ViewContext?.HttpContext);
            output.Attributes.SetAttribute("lang", locale);
        }
    }

    internal static class I18nTagHelperCore
    {
        private static readonly string[] TranslatableAttributes =
        [
            "placeholder",
            "title",
            "aria-label",
            "content"
        ];

        public static void ApplyAttributes(IUiTextLocalizer localizer, string locale, TagHelperOutput output)
        {
            foreach (var attribute in TranslatableAttributes)
            {
                var attrKey = GetAttributeString(output.Attributes, $"data-i18n-{attribute}");
                if (string.IsNullOrWhiteSpace(attrKey))
                {
                    continue;
                }

                var translated = localizer.Translate(locale, attrKey);
                if (translated is not null)
                {
                    output.Attributes.SetAttribute(attribute, translated);
                }
            }
        }

        public static string? GetAttributeString(TagHelperAttributeList attributes, string name)
        {
            if (!attributes.TryGetAttribute(name, out var attribute) || attribute.Value is null)
            {
                return null;
            }

            if (attribute.Value is string str)
            {
                return str;
            }

            if (attribute.Value is IHtmlContent htmlContent)
            {
                using var writer = new StringWriter();
                htmlContent.WriteTo(writer, HtmlEncoder.Default);
                return WebUtility.HtmlDecode(writer.ToString());
            }

            return attribute.Value.ToString();
        }
    }

    /// <summary>
    /// Tự động dịch nội dung văn bản của mọi phần tử có data-i18n hoặc data-i18n-text ngay lúc SSR.
    /// </summary>
    [HtmlTargetElement(Attributes = "data-i18n")]
    [HtmlTargetElement(Attributes = "data-i18n-text")]
    public sealed class I18nContentTagHelper : TagHelper
    {
        private readonly IUiTextLocalizer _localizer;

        public I18nContentTagHelper(IUiTextLocalizer localizer) => _localizer = localizer;

        public override int Order => 100;

        [ViewContext]
        [HtmlAttributeNotBound]
        public ViewContext? ViewContext { get; set; }

        public override async Task ProcessAsync(TagHelperContext context, TagHelperOutput output)
        {
            if (output.Attributes.ContainsName("data-i18n-vue"))
            {
                return;
            }

            var locale = _localizer.ResolveLocale(ViewContext?.HttpContext);

            var key = I18nTagHelperCore.GetAttributeString(output.Attributes, "data-i18n");
            if (!string.IsNullOrWhiteSpace(key))
            {
                var translated = _localizer.Translate(locale, key);
                if (translated is not null)
                {
                    var suffix = I18nTagHelperCore.GetAttributeString(output.Attributes, "data-i18n-suffix") ?? string.Empty;
                    output.Content.SetContent(translated + suffix);
                }
            }
            else
            {
                var textKey = I18nTagHelperCore.GetAttributeString(output.Attributes, "data-i18n-text");
                if (!string.IsNullOrWhiteSpace(textKey))
                {
                    var translated = _localizer.Translate(locale, textKey);
                    if (translated is not null)
                    {
                        var childContent = (await output.GetChildContentAsync()).GetContent();
                        var firstTagIndex = childContent.IndexOf('<');
                        var encoded = HtmlEncoder.Default.Encode(translated);
                        if (firstTagIndex >= 0)
                        {
                            output.Content.SetHtmlContent($"{encoded} {childContent[firstTagIndex..]}");
                        }
                        else
                        {
                            output.Content.SetContent(translated);
                        }
                    }
                }
            }

            I18nTagHelperCore.ApplyAttributes(_localizer, locale, output);
        }
    }

    /// <summary>
    /// Dịch các thuộc tính data-i18n-* cho thẻ void (input, meta, img) mà không yêu cầu tự đóng '/&gt;' trong Razor.
    /// </summary>
    [HtmlTargetElement("input", Attributes = "data-i18n-placeholder", TagStructure = TagStructure.WithoutEndTag)]
    [HtmlTargetElement("input", Attributes = "data-i18n-title", TagStructure = TagStructure.WithoutEndTag)]
    [HtmlTargetElement("input", Attributes = "data-i18n-aria-label", TagStructure = TagStructure.WithoutEndTag)]
    [HtmlTargetElement("meta", Attributes = "data-i18n-content", TagStructure = TagStructure.WithoutEndTag)]
    [HtmlTargetElement("img", Attributes = "data-i18n-title", TagStructure = TagStructure.WithoutEndTag)]
    [HtmlTargetElement("img", Attributes = "data-i18n-aria-label", TagStructure = TagStructure.WithoutEndTag)]
    public sealed class I18nVoidAttributeTagHelper : TagHelper
    {
        private readonly IUiTextLocalizer _localizer;

        public I18nVoidAttributeTagHelper(IUiTextLocalizer localizer) => _localizer = localizer;

        public override int Order => 100;

        [ViewContext]
        [HtmlAttributeNotBound]
        public ViewContext? ViewContext { get; set; }

        public override void Process(TagHelperContext context, TagHelperOutput output)
        {
            if (output.Attributes.ContainsName("data-i18n-vue"))
            {
                return;
            }

            var locale = _localizer.ResolveLocale(ViewContext?.HttpContext);
            I18nTagHelperCore.ApplyAttributes(_localizer, locale, output);
        }
    }

    /// <summary>
    /// Dịch các thuộc tính data-i18n-(placeholder|title|aria-label) cho thẻ không-void không mang data-i18n.
    /// </summary>
    [HtmlTargetElement("a", Attributes = "data-i18n-title")]
    [HtmlTargetElement("a", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("article", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("aside", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("button", Attributes = "data-i18n-title")]
    [HtmlTargetElement("button", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("details", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("dialog", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("div", Attributes = "data-i18n-title")]
    [HtmlTargetElement("div", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("footer", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("form", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("header", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("label", Attributes = "data-i18n-title")]
    [HtmlTargetElement("label", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("li", Attributes = "data-i18n-title")]
    [HtmlTargetElement("li", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("main", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("nav", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("ol", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("p", Attributes = "data-i18n-title")]
    [HtmlTargetElement("section", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("select", Attributes = "data-i18n-title")]
    [HtmlTargetElement("select", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("span", Attributes = "data-i18n-title")]
    [HtmlTargetElement("span", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("summary", Attributes = "data-i18n-title")]
    [HtmlTargetElement("summary", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("textarea", Attributes = "data-i18n-placeholder")]
    [HtmlTargetElement("textarea", Attributes = "data-i18n-title")]
    [HtmlTargetElement("textarea", Attributes = "data-i18n-aria-label")]
    [HtmlTargetElement("ul", Attributes = "data-i18n-aria-label")]
    public sealed class I18nAttributeTagHelper : TagHelper
    {
        private readonly IUiTextLocalizer _localizer;

        public I18nAttributeTagHelper(IUiTextLocalizer localizer) => _localizer = localizer;

        public override int Order => 101;

        [ViewContext]
        [HtmlAttributeNotBound]
        public ViewContext? ViewContext { get; set; }

        public override void Process(TagHelperContext context, TagHelperOutput output)
        {
            if (output.Attributes.ContainsName("data-i18n-vue")
                || output.Attributes.ContainsName("data-i18n")
                || output.Attributes.ContainsName("data-i18n-text"))
            {
                return;
            }

            var locale = _localizer.ResolveLocale(ViewContext?.HttpContext);
            I18nTagHelperCore.ApplyAttributes(_localizer, locale, output);
        }
    }
}
