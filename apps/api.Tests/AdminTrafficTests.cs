using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using JovieJoy.Api.Data;
using JovieJoy.Api.Data.Entities;
using JovieJoy.Api.Services;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace JovieJoy.Api.Tests;

public sealed class FakeTraffic : ICloudflareTraffic
{
    public TrafficReport? Report { get; set; }
    public (DateOnly From, DateOnly To)? LastRange { get; private set; }

    public Task<TrafficReport?> GetAsync(DateOnly from, DateOnly to, CancellationToken ct)
    {
        LastRange = (from, to);
        return Task.FromResult(Report);
    }
}

public sealed class AdminTrafficTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;
    private readonly FakeTraffic _traffic = new();

    public AdminTrafficTests(ApiFactory factory) => _factory = factory;

    private async Task<HttpClient> AdminClient()
    {
        var app = _factory.WithWebHostBuilder(b => b.ConfigureTestServices(s =>
        {
            s.RemoveAll<ICloudflareTraffic>();
            s.AddSingleton<ICloudflareTraffic>(_traffic);
        }));
        var client = app.CreateClient();
        var admin = await _factory.CreateAdminClientAsync();
        client.DefaultRequestHeaders.Authorization = admin.DefaultRequestHeaders.Authorization;
        return client;
    }

    [Fact]
    public async Task Requires_admin()
    {
        var resp = await _factory.CreateClient().GetAsync("/api/admin/analytics/traffic");
        Assert.Equal(HttpStatusCode.Unauthorized, resp.StatusCode);
    }

    [Fact]
    public async Task Combines_cloudflare_visits_with_signups_and_orders_in_range()
    {
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var freebie = new Freebie { Slug = $"t-{Guid.NewGuid():N}", Title = "T", Excerpt = "e" };
            db.Freebies.Add(freebie);
            db.FreebieRequests.Add(new FreebieRequest
            {
                FreebieId = freebie.Id, Email = "in@range.test", Token = Guid.NewGuid().ToString("N"),
                ExpiresAt = DateTime.UtcNow.AddDays(7), CreatedAt = DateTime.UtcNow.AddDays(-1),
            });
            db.FreebieRequests.Add(new FreebieRequest
            {
                FreebieId = freebie.Id, Email = "old@range.test", Token = Guid.NewGuid().ToString("N"),
                ExpiresAt = DateTime.UtcNow, CreatedAt = DateTime.UtcNow.AddDays(-40),
            });
            await db.SaveChangesAsync();
        }
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        _traffic.Report = new TrafficReport(
            Visits: 25, PageViews: 76,
            Daily: [new TrafficDay(today.ToString("yyyy-MM-dd"), 6, 30)],
            TopPages: [new TrafficCount("/pages/freebies", 19)],
            Sources: [new TrafficCount("l.instagram.com", 7)],
            Countries: [new TrafficCount("AU", 56)],
            Devices: [new TrafficCount("mobile", 50)]);

        var client = await AdminClient();
        var json = await client.GetFromJsonAsync<JsonElement>("/api/admin/analytics/traffic?days=7");

        Assert.Equal((today.AddDays(-6), today), _traffic.LastRange);
        Assert.True(json.GetProperty("configured").GetBoolean());
        Assert.Equal(25, json.GetProperty("visits").GetInt32());
        Assert.Equal(76, json.GetProperty("pageViews").GetInt32());
        Assert.Equal(1, json.GetProperty("freebieSignups").GetInt32());
        Assert.Equal("l.instagram.com", json.GetProperty("sources")[0].GetProperty("label").GetString());
    }

    [Fact]
    public async Task Still_reports_signups_when_cloudflare_is_not_configured()
    {
        _traffic.Report = null;
        var client = await AdminClient();

        var json = await client.GetFromJsonAsync<JsonElement>("/api/admin/analytics/traffic?days=30");

        Assert.False(json.GetProperty("configured").GetBoolean());
        Assert.True(json.TryGetProperty("freebieSignups", out _));
    }

    [Theory]
    [InlineData(0, 7)]
    [InlineData(500, 90)]
    public async Task Clamps_range_to_what_cloudflare_keeps(int requested, int expected)
    {
        var client = await AdminClient();
        await client.GetAsync($"/api/admin/analytics/traffic?days={requested}");
        var (from, to) = _traffic.LastRange!.Value;
        Assert.Equal(expected - 1, to.DayNumber - from.DayNumber);
    }
}
