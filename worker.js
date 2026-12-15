const BASE_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  "Accept": "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9"
};

const pad = (n) => String(n).padStart(2, "0");
const fmtD = (d) => `${pad(d.getUTCDate())}-${pad(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}`;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "no-store",
  "Content-Type": "application/json"
};

async function handleNseProxy(url) {
  try {
    const mode = (url.searchParams.get("mode") || "").toLowerCase();

    if (mode === "ban") {
      const br = await fetch("https://nsearchives.nseindia.com/content/fo/fo_secban.csv", {
        headers: BASE_HEADERS
      });
      const text = await br.text();
      const banned = text
        .split(/\r?\n/)
        .map((l) => (l.split(",")[1] || "").replace(/"/g, "").trim().toUpperCase())
        .filter((x) => x && x !== "SYMBOL");
      return new Response(JSON.stringify({ banned }), { status: 200, headers: CORS_HEADERS });
    }

    const symbol = (url.searchParams.get("symbol") || "GMRAIRPORT").trim().toUpperCase();

    const init = await fetch("https://www.nseindia.com/report-detail/eq_security", {
      headers: BASE_HEADERS
    });
    const rawCookies = init.headers.getSetCookie
      ? init.headers.getSetCookie()
      : [init.headers.get("set-cookie") || ""];
    const cookies = rawCookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ");

    const to = new Date();
    const from = new Date(to.getTime() - 55 * 86400000);
    const nseUrl = `https://www.nseindia.com/api/historicalOR/generateSecurityWiseHistoricalData?from=${fmtD(from)}&to=${fmtD(to)}&symbol=${encodeURIComponent(symbol)}&type=priceVolumeDeliverable&series=EQ`;

    const r = await fetch(nseUrl, {
      headers: {
        ...BASE_HEADERS,
        Cookie: cookies,
        Referer: "https://www.nseindia.com/report-detail/eq_security"
      }
    });

    return new Response(await r.text(), { status: r.status, headers: CORS_HEADERS });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: CORS_HEADERS
    });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Matches both /api/nse-proxy and the app's default /.netlify/functions/nse-proxy path
    if (
      url.pathname === "/api/nse-proxy" ||
      url.pathname === "/.netlify/functions/nse-proxy"
    ) {
      return handleNseProxy(url);
    }

    return env.ASSETS.fetch(request);
  }
};
