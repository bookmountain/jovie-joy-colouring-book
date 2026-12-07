using System.Globalization;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace JovieJoy.Api.Services;

public class CloudflareAnalyticsOptions
{
    // Needs only Account → Account Analytics: Read.
    public string ApiToken { get; set; } = "";
    public string AccountId { get; set; } = "";
    // Web Analytics site tag (Cloudflare → Analytics → Web Analytics → site).
    public string SiteTag { get; set; } = "";
    // The storefront host; referrers from it are internal clicks, not sources.
    public string SiteHost { get; set; } = "";
}

public record TrafficDay(string Date, int Visits, int PageViews);
public record TrafficCount(string Label, int Count);
public record TrafficReport(
    int Visits,
    int PageViews,
    IReadOnlyList<TrafficDay> Daily,
    IReadOnlyList<TrafficCount> TopPages,
    IReadOnlyList<TrafficCount> Sources,
    IReadOnlyList<TrafficCount> Countries,
    IReadOnlyList<TrafficCount> Devices);

public interface ICloudflareTraffic
{
    /// <summary>Real-browser traffic for the inclusive UTC date range, or null when not configured.</summary>
    Task<TrafficReport?> GetAsync(DateOnly from, DateOnly to, CancellationToken ct);
}

/// <summary>
/// Reads Cloudflare Web Analytics. Its beacon only fires in browsers that run the
/// page's JavaScript, so scanners, curl and most crawlers that inflate the zone's
/// request counts are left out. Admin pages are excluded so our own visits don't count.
/// </summary>
public sealed class CloudflareTrafficService(
    HttpClient http,
    IOptions<CloudflareAnalyticsOptions> options,
    IMemoryCache cache) : ICloudflareTraffic
{
    private static readonly TimeSpan CacheFor = TimeSpan.FromMinutes(10);

    private const string Query = """
    query($account: String!, $filter: AccountRumPageloadEventsAdaptiveGroupsFilter_InputObject!) {
      viewer { accounts(filter: { accountTag: $account }) {
        total: rumPageloadEventsAdaptiveGroups(limit: 1, filter: $filter) { count sum { visits } }
        byDay: rumPageloadEventsAdaptiveGroups(limit: 100, filter: $filter, orderBy: [date_ASC]) { count sum { visits } dimensions { date } }
        pages: rumPageloadEventsAdaptiveGroups(limit: 10, filter: $filter, orderBy: [count_DESC]) { count dimensions { requestPath } }
        sources: rumPageloadEventsAdaptiveGroups(limit: 15, filter: $filter, orderBy: [count_DESC]) { count dimensions { refererHost } }
        countries: rumPageloadEventsAdaptiveGroups(limit: 10, filter: $filter, orderBy: [count_DESC]) { count dimensions { countryName } }
        devices: rumPageloadEventsAdaptiveGroups(limit: 5, filter: $filter, orderBy: [count_DESC]) { count dimensions { deviceType } }
      } }
    }
    """;

    private readonly CloudflareAnalyticsOptions _opts = options.Value;

    public async Task<TrafficReport?> GetAsync(DateOnly from, DateOnly to, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(_opts.ApiToken) ||
            string.IsNullOrWhiteSpace(_opts.AccountId) ||
            string.IsNullOrWhiteSpace(_opts.SiteTag))
            return null;

        var key = $"cf-traffic:{from:yyyy-MM-dd}:{to:yyyy-MM-dd}";
        if (cache.TryGetValue(key, out TrafficReport? cached)) return cached;

        var report = await FetchAsync(from, to, ct);
        cache.Set(key, report, CacheFor);
        return report;
    }

    private async Task<TrafficReport> FetchAsync(DateOnly from, DateOnly to, CancellationToken ct)
    {
        var payload = new
        {
            query = Query,
            variables = new
            {
                account = _opts.AccountId,
                filter = new Dictionary<string, object>
                {
                    ["siteTag"] = _opts.SiteTag,
                    ["datetime_geq"] = $"{from:yyyy-MM-dd}T00:00:00Z",
                    ["datetime_lt"] = $"{to.AddDays(1):yyyy-MM-dd}T00:00:00Z",
                    ["AND"] = new[] { new Dictionary<string, string> { ["requestPath_notlike"] = "/admin%" } },
                },
            },
        };
        using var req = new HttpRequestMessage(HttpMethod.Post, "https://api.cloudflare.com/client/v4/graphql")
        {
            Content = JsonContent.Create(payload),
        };
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _opts.ApiToken);
        using var resp = await http.SendAsync(req, ct);
        resp.EnsureSuccessStatusCode();
        using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync(ct));
        var root = doc.RootElement;

        if (root.TryGetProperty("errors", out var errors) && errors.ValueKind == JsonValueKind.Array && errors.GetArrayLength() > 0)
            throw new InvalidOperationException($"Cloudflare analytics query failed: {errors[0].GetProperty("message").GetString()}");

        var acct = root.GetProperty("data").GetProperty("viewer").GetProperty("accounts")[0];

        var total = acct.GetProperty("total").EnumerateArray().FirstOrDefault();
        var visits = total.ValueKind == JsonValueKind.Object ? Visits(total) : 0;
        var pageViews = total.ValueKind == JsonValueKind.Object ? total.GetProperty("count").GetInt32() : 0;

        var byDay = acct.GetProperty("byDay").EnumerateArray()
            .ToDictionary(g => Dim(g, "date"), g => (Visits: Visits(g), Views: g.GetProperty("count").GetInt32()));
        var daily = new List<TrafficDay>();
        for (var d = from; d <= to; d = d.AddDays(1))
        {
            var date = d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            var hit = byDay.GetValueOrDefault(date);
            daily.Add(new TrafficDay(date, hit.Visits, hit.Views));
        }

        var siteHost = _opts.SiteHost.Trim().ToLowerInvariant();
        bool IsInternal(string host) =>
            siteHost.Length > 0 && (host.Equals(siteHost, StringComparison.OrdinalIgnoreCase) ||
                                    host.Equals($"www.{siteHost}", StringComparison.OrdinalIgnoreCase));

        return new TrafficReport(
            visits,
            pageViews,
            daily,
            Counts(acct, "pages", "requestPath"),
            Counts(acct, "sources", "refererHost").Where(s => !IsInternal(s.Label)).Take(10).ToList(),
            Counts(acct, "countries", "countryName"),
            Counts(acct, "devices", "deviceType"));
    }

    private static int Visits(JsonElement group) => group.GetProperty("sum").GetProperty("visits").GetInt32();

    private static string Dim(JsonElement group, string name) =>
        group.GetProperty("dimensions").GetProperty(name).GetString() ?? "";

    private static List<TrafficCount> Counts(JsonElement acct, string alias, string dimension) =>
        acct.GetProperty(alias).EnumerateArray()
            .Select(g => new TrafficCount(Dim(g, dimension), g.GetProperty("count").GetInt32()))
            .ToList();
}
