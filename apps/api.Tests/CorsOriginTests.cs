using Microsoft.AspNetCore.Hosting;

namespace JovieJoy.Api.Tests;

public sealed class ProductionCorsApiFactory : ApiFactory
{
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.UseSetting("WebAppUrl", "https://zoeandbook.com");
    }
}

public sealed class CorsOriginTests : IClassFixture<ProductionCorsApiFactory>
{
    private readonly ProductionCorsApiFactory _factory;

    public CorsOriginTests(ProductionCorsApiFactory factory) => _factory = factory;

    private async Task<string?> PreflightAllowedOrigin(string origin)
    {
        var client = _factory.CreateClient();
        using var req = new HttpRequestMessage(HttpMethod.Options, "/api/freebies/any/request");
        req.Headers.Add("Origin", origin);
        req.Headers.Add("Access-Control-Request-Method", "POST");
        req.Headers.Add("Access-Control-Request-Headers", "content-type");
        var resp = await client.SendAsync(req);
        return resp.Headers.TryGetValues("Access-Control-Allow-Origin", out var values)
            ? values.Single()
            : null;
    }

    [Theory]
    [InlineData("https://zoeandbook.com")]
    [InlineData("https://www.zoeandbook.com")]
    public async Task Storefront_is_allowed_from_both_apex_and_www(string origin)
    {
        Assert.Equal(origin, await PreflightAllowedOrigin(origin));
    }

    [Fact]
    public async Task Unrelated_origins_are_still_rejected()
    {
        Assert.Null(await PreflightAllowedOrigin("https://evil.example"));
        Assert.Null(await PreflightAllowedOrigin("https://www.evil.zoeandbook.com.example"));
    }
}
