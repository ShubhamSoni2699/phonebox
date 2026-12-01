using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;

namespace PhoneBox.Agent.Projects;

/// <summary>Why a project service could not be read: unreachable, refused (the key), limited (rate limit) or unreadable
/// (an answer PhoneBox does not understand). The message is fixed text with the service's name only, never the
/// address, a header or an underlying exception, so it is safe to show on the phone.</summary>
public sealed class ProjectFailure(string state, string note, TimeSpan? retryAfter = null) : Exception(note)
{
    public string State { get; } = state;
    public TimeSpan? RetryAfter { get; } = retryAfter;
}

/// <summary>
/// The only way the agent talks to a project service: GET to the service's own route list (MCP's JSON-RPC POST to
/// the base address is the one exception, used by the Cadence reader), no redirects, HTTPS or loopback HTTP, a 20 s
/// timeout, a 4 MB answer and the last ETag sent back so an unchanged answer costs nothing.
/// </summary>
public sealed class ProjectClient
{
    public const int MaxBytes = 4 * 1024 * 1024;
    private readonly string _name;
    private readonly Uri _base;
    private readonly IReadOnlyDictionary<string, string> _headers;
    private readonly string[][] _routes;
    private readonly HttpClient _http;
    private readonly Dictionary<string, (string ETag, byte[] Body)> _cache = [];
    private readonly Lock _cacheLock = new();

    /// <param name="routes">Allowed paths relative to <paramref name="baseUrl"/>, like "/stocks/analytics"; "{key}" stands
    /// for any one path segment. A query string is always allowed.</param>
    public ProjectClient(string name, string baseUrl, IReadOnlyDictionary<string, string> headers, IReadOnlyList<string> routes,
        HttpMessageHandler? handler = null)
    {
        if (!Uri.TryCreate(baseUrl, UriKind.Absolute, out var uri)) throw new ArgumentException("not an address", nameof(baseUrl));
        var loopback = uri.IsLoopback;
        if (!(uri.Scheme == Uri.UriSchemeHttps || (uri.Scheme == Uri.UriSchemeHttp && loopback)))
            throw new ArgumentException("HTTPS, or HTTP to this computer only", nameof(baseUrl));
        _name = name;
        _base = new Uri(uri.ToString().TrimEnd('/') + "/");
        _headers = headers;
        _routes = routes.Select(r => r.Trim('/').Split('/')).ToArray();
        _http = new HttpClient(handler ?? new SocketsHttpHandler { AllowAutoRedirect = false, PooledConnectionLifetime = TimeSpan.FromMinutes(5) })
        { Timeout = TimeSpan.FromSeconds(20) };
    }

    private bool Allowed(string path)
    {
        var segments = path.Trim('/').Split('/');
        if (segments.Any(s => s is "" or "." or ".." || s.Contains('\\') || s.Contains('%'))) return false;
        return _routes.Any(r => r.Length == segments.Length && r.Zip(segments).All(p => p.First == "{key}" || p.First == p.Second));
    }

    /// <summary>GET of one allowed route. Throws <see cref="ProjectFailure"/> for anything but a JSON answer.</summary>
    public async Task<JsonDocument> GetJsonAsync(string relativePathAndQuery, CancellationToken ct)
    {
        var q = relativePathAndQuery.IndexOf('?');
        var path = q < 0 ? relativePathAndQuery : relativePathAndQuery[..q];
        if (!Allowed(path)) throw new ProjectFailure("unreadable", $"{_name}: that request is not allowed");
        using var req = new HttpRequestMessage(HttpMethod.Get, new Uri(_base, relativePathAndQuery.TrimStart('/')));
        AddHeaders(req, null);
        (string ETag, byte[] Body) cached;
        bool hasCached;
        lock (_cacheLock) hasCached = _cache.TryGetValue(relativePathAndQuery, out cached);
        if (hasCached) req.Headers.IfNoneMatch.Add(new EntityTagHeaderValue(cached.ETag, cached.ETag.StartsWith("W/")));
        using var res = await Send(req, ct);
        if (res.StatusCode == HttpStatusCode.NotModified && hasCached) return Parse(cached.Body);
        var body = await Read(res, ct);
        var doc = Parse(body);
        if (res.Headers.ETag is { } etag)
            lock (_cacheLock) _cache[relativePathAndQuery] = (etag.ToString(), body);
        return doc;
    }

    /// <summary>MCP over Streamable HTTP: one JSON-RPC message POSTed to the base address. The answer may be JSON or an
    /// event stream; the first message in it is returned with the response headers (Mcp-Session-Id).</summary>
    internal async Task<(JsonDocument Body, HttpResponseHeaders Headers)> PostRpcAsync(string json, IReadOnlyDictionary<string, string>? extraHeaders, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, new Uri(_base.ToString().TrimEnd('/')))
        { Content = new StringContent(json, Encoding.UTF8, "application/json") };
        AddHeaders(req, extraHeaders);
        req.Headers.Accept.ParseAdd("application/json");
        req.Headers.Accept.ParseAdd("text/event-stream");
        var res = await Send(req, ct);
        try
        {
            var body = await Read(res, ct);
            if (res.Content.Headers.ContentType?.MediaType == "text/event-stream") body = FirstEvent(body);
            return (Parse(body), res.Headers);
        }
        finally { res.Dispose(); }
    }

    private void AddHeaders(HttpRequestMessage req, IReadOnlyDictionary<string, string>? extra)
    {
        foreach (var (k, v) in _headers) req.Headers.TryAddWithoutValidation(k, v);
        if (extra is not null) foreach (var (k, v) in extra) req.Headers.TryAddWithoutValidation(k, v);
    }

    private async Task<HttpResponseMessage> Send(HttpRequestMessage req, CancellationToken ct)
    {
        HttpResponseMessage res;
        try { res = await _http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct); }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception) { throw new ProjectFailure("unreachable", $"{_name} is not answering"); }
        var code = (int)res.StatusCode;
        if (code is >= 200 and < 300 || res.StatusCode == HttpStatusCode.NotModified) return res;
        var retry = res.Headers.RetryAfter is { } ra ? ra.Delta ?? (ra.Date is { } d ? d - DateTimeOffset.UtcNow : null) : null;
        res.Dispose();
        throw code switch
        {
            >= 300 and < 400 => new ProjectFailure("unreachable", $"{_name} redirected; check the address"),
            401 or 403 => new ProjectFailure("refused", $"{_name} refused the key"),
            429 => new ProjectFailure("limited", $"{_name} asked PhoneBox to slow down", retry),
            >= 500 => new ProjectFailure("unreachable", $"{_name} is not answering"),
            _ => new ProjectFailure("unreadable", $"Can't read {_name}'s answer"),
        };
    }

    private async Task<byte[]> Read(HttpResponseMessage res, CancellationToken ct)
    {
        try
        {
            if (res.Content.Headers.ContentLength > MaxBytes) throw new ProjectFailure("unreadable", $"Can't read {_name}'s answer");
            await using var s = await res.Content.ReadAsStreamAsync(ct);
            using var ms = new MemoryStream();
            var buf = new byte[81920];
            int n;
            while ((n = await s.ReadAsync(buf, ct)) > 0)
            {
                if (ms.Length + n > MaxBytes) throw new ProjectFailure("unreadable", $"Can't read {_name}'s answer");
                ms.Write(buf, 0, n);
            }
            return ms.ToArray();
        }
        catch (ProjectFailure) { throw; }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception) { throw new ProjectFailure("unreachable", $"{_name} is not answering"); }
    }

    private JsonDocument Parse(byte[] body)
    {
        try { return JsonDocument.Parse(body); }
        catch (JsonException) { throw new ProjectFailure("unreadable", $"Can't read {_name}'s answer"); }
    }

    /// <summary>The data of the first event in a server-sent-events body (its data: lines joined).</summary>
    private static byte[] FirstEvent(byte[] body)
    {
        var text = Encoding.UTF8.GetString(body).Replace("\r\n", "\n");
        var data = new StringBuilder();
        foreach (var line in text.Split('\n'))
        {
            if (line.Length == 0) { if (data.Length > 0) break; continue; }
            if (line.StartsWith("data:")) data.Append(data.Length > 0 ? "\n" : "").Append(line[5..].TrimStart());
        }
        return Encoding.UTF8.GetBytes(data.ToString());
    }
}
