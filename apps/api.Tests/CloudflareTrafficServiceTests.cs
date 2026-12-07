using System.Net;
using System.Text;
using System.Text.Json;
using JovieJoy.Api.Services;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace JovieJoy.Api.Tests;

public class CloudflareTrafficServiceTests
{
    private const string CannedResponse = """
    {"data":{"viewer":{"accounts":[{
      "total":[{"count":76,"sum":{"visits":25}}],
      "byDay":[
        {"count":3,"sum":{"visits":1},"dimensions":{"date":"2026-12-01"}},
        {"count":30,"sum":{"visits":6},"dimensions":{"date":"2026-12-03"}}],
      "pages":[{"count":19,"dimensions":{"requestPath":"/pages/freebies"}}],
      "sources":[
        {"count":49,"dimensions":{"refererHost":"zoeandbook.com"}},
        {"count":14,"dimensions":{"refererHost":""}},
        {"count":7,"dimensions":{"refererHost":"l.instagram.com"}},
        {"count":2,"dimensions":{"refererHost":"www.zoeandbook.com"}}],
      "countries":[{"count":56,"dimensions":{"countryName":"AU"}}],
      "devices":[{"count":50,"dimensions":{"deviceType":"mobile"}}]
    }]}},"errors":null}
    """;

    [Fact]
    public async Task Returns_null_without_calling_cloudflare_when_not_configured()
    {
        var handler = new RecordingHandler(CannedResponse);
        var service = CreateService(handler, apiToken: "");

        var report = await service.GetAsync(new DateOnly(2026, 12, 1), new DateOnly(2026, 12, 3), default);

        Assert.Null(report);
        Assert.Equal(0, handler.Calls);
    }

    [Fact]
    public async Task Queries_real_browser_pageloads_excluding_admin_and_parses_report()
    {
        var handler = new RecordingHandler(CannedResponse);
        var service = CreateService(handler);

        var report = await service.GetAsync(new DateOnly(2026, 12, 1), new DateOnly(2026, 12, 3), default);

        Assert.NotNull(report);
        Assert.Equal("Bearer cf-token", handler.Authorization);
        using var body = JsonDocument.Parse(handler.Body!);
        var vars = body.RootElement.GetProperty("variables");
        Assert.Equal("acct", vars.GetProperty("account").GetString());
        var filter = vars.GetProperty("filter");
        Assert.Equal("site", filter.GetProperty("siteTag").GetString());
        Assert.Equal("2026-12-01T00:00:00Z", filter.GetProperty("datetime_geq").GetString());
        Assert.Equal("2026-12-04T00:00:00Z", filter.GetProperty("datetime_lt").GetString());
        Assert.Contains("/admin%", filter.GetRawText());

        Assert.Equal(25, report.Visits);
        Assert.Equal(76, report.PageViews);
        // Missing days are filled in so the chart has one bar per day.
        Assert.Equal(["2026-12-01", "2026-12-02", "2026-12-03"], report.Daily.Select(d => d.Date));
        Assert.Equal([1, 0, 6], report.Daily.Select(d => d.Visits));
        Assert.Equal("/pages/freebies", report.TopPages.Single().Label);
        // Clicks between the site's own pages are not a traffic source.
        Assert.Equal(["", "l.instagram.com"], report.Sources.Select(s => s.Label));
        Assert.Equal("AU", report.Countries.Single().Label);
        Assert.Equal("mobile", report.Devices.Single().Label);
    }

    [Fact]
    public async Task Caches_reports_per_range()
    {
        var handler = new RecordingHandler(CannedResponse);
        var service = CreateService(handler);

        await service.GetAsync(new DateOnly(2026, 12, 1), new DateOnly(2026, 12, 3), default);
        await service.GetAsync(new DateOnly(2026, 12, 1), new DateOnly(2026, 12, 3), default);

        Assert.Equal(1, handler.Calls);
    }

    [Fact]
    public async Task Throws_when_cloudflare_returns_graphql_errors()
    {
        var handler = new RecordingHandler("""{"data":null,"errors":[{"message":"bad token"}]}""");
        var service = CreateService(handler);

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            service.GetAsync(new DateOnly(2026, 12, 1), new DateOnly(2026, 12, 3), default));
    }

    private static CloudflareTrafficService CreateService(HttpMessageHandler handler, string apiToken = "cf-token") =>
        new(
            new HttpClient(handler),
            Options.Create(new CloudflareAnalyticsOptions
            {
                ApiToken = apiToken,
                AccountId = "acct",
                SiteTag = "site",
                SiteHost = "zoeandbook.com",
            }),
            new MemoryCache(new MemoryCacheOptions()));

    private sealed class RecordingHandler(string response) : HttpMessageHandler
    {
        public int Calls { get; private set; }
        public string? Authorization { get; private set; }
        public string? Body { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken)
        {
            Calls++;
            Authorization = request.Headers.Authorization?.ToString();
            Body = request.Content is null ? null : await request.Content.ReadAsStringAsync(cancellationToken);
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(response, Encoding.UTF8, "application/json"),
            };
        }
    }
}
