/**
 * Zero-Dependency Netlify Serverless Function for Live NSE India Data
 * Place at: netlify/functions/nse-proxy.js
 *
 * Modes:
 * 1) mode=delivery : Equity 30-Trading-Day Price, Volume & Deliverable Qty (EQ series)
 *    GET /.netlify/functions/nse-proxy?mode=delivery&symbol=GMRAIRPORT
 * 2) mode=option   : Stock Option Contract Historical OHLC + Last Price + Close + OI
 *    GET /.netlify/functions/nse-proxy?mode=option&symbol=GMRAIRPORT&expiry=29-Dec-2026&optionType=CE&strike=105
 * 3) mode=ban      : Daily NSE F&O Security in Ban Period list (fo_secban.csv)
 *    GET /.netlify/functions/nse-proxy?mode=ban
 */
const BASE_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9",
  Connection: "keep-alive"
};

function fmtDDMMYYYY(dateObj, sep = "-") {
  const dd = String(dateObj.getUTCDate()).padStart(2, "0");
  const mm = String(dateObj.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = dateObj.getUTCFullYear();
  return `${dd}${sep}${mm}${sep}${yyyy}`;
}

function fmtDDMMMYYYY(rawExpiry) {
  const s = String(rawExpiry || "").trim();
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const mNum = s.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (mNum) {
    const idx = Number(mNum[2]) - 1;
    if (months[idx]) return `${mNum[1]}-${months[idx]}-${mNum[3]}`;
  }
  const mTxt = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (mTxt) {
    const cap = mTxt[2].charAt(0).toUpperCase() + mTxt[2].slice(1).toLowerCase();
    return `${mTxt[1].padStart(2, "0")}-${cap}-${mTxt[3]}`;
  }
  return s;
}

async function getNseCookieJar() {
  const res = await fetch("https://www.nseindia.com/report-detail/eq_security", {
    headers: BASE_HEADERS,
    signal: AbortSignal.timeout(6500)
  });
  const rawCookies =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : (res.headers.get("set-cookie") || "").split(/,(?=[^;]+=[^;]+)/);
  return rawCookies
    .map((c) => c.split(";")[0].trim())
    .filter(Boolean)
    .join("; ");
}

exports.handler = async (event) => {
  const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
    "Content-Type": "application/json; charset=utf-8"
  };

  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: corsHeaders, body: "" };
  }

  try {
    const params = event.queryStringParameters || {};
    const mode = String(params.mode || "delivery").toLowerCase();

    // 1) NSE Official F&O Ban List (nsearchives fo_secban.csv)
    if (mode === "ban") {
      const banResp = await fetch("https://nsearchives.nseindia.com/content/fo/fo_secban.csv", {
        headers: BASE_HEADERS,
        signal: AbortSignal.timeout(6500)
      });
      if (!banResp.ok) {
        return { statusCode: 200, headers: corsHeaders, body: JSON.stringify({ banned: [], date: "" }) };
      }
      const csvText = await banResp.text();
      const lines = csvText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      let reportDate = "";
      const banned = [];
      for (const line of lines) {
        if (/securities in ban/i.test(line)) {
          const dm = line.match(/(\d{1,2}[-/][A-Za-z0-9]{2,3}[-/]\d{2,4})/);
          if (dm) reportDate = dm[1];
          continue;
        }
        const parts = line.split(",").map((s) => s.replace(/"/g, "").trim());
        const candidate = (parts[1] || parts[0] || "").toUpperCase();
        if (candidate && !["SL. NO", "SYMBOL", "NIL", "NONE"].includes(candidate) && /^[A-Z0-9&-]+$/.test(candidate)) {
          banned.push(candidate);
        }
      }
      return {
        statusCode: 200,
        headers: corsHeaders,
        body: JSON.stringify({ date: reportDate, banned })
      };
    }

    const symbol = String(params.symbol || "GMRAIRPORT").trim().toUpperCase();
    if (!/^[A-Z0-9&-]{1,24}$/.test(symbol)) {
      return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: "Invalid symbol" }) };
    }
    const now = new Date();
    const fromDt = new Date(now.getTime() - 55 * 86400000);
    const cookieHeader = await getNseCookieJar();

    // 2) NSE Option Contract Historical Data
    if (mode === "option") {
      const optionType = String(params.optionType || "CE").toUpperCase();
      const strikeRaw = Number(params.strike || 0);
      const strikeFixed = Number.isInteger(strikeRaw) ? strikeRaw.toFixed(2) : String(strikeRaw);
      const expiryFormatted = fmtDDMMMYYYY(params.expiry || "");
      const year = (expiryFormatted.match(/(\d{4})$/) || [null, String(now.getUTCFullYear())])[1];

      const urls = [
        `https://www.nseindia.com/api/historicalOR/foCPV?from=${fmtDDMMYYYY(fromDt)}&to=${fmtDDMMYYYY(now)}&instrumentType=OPTSTK&symbol=${encodeURIComponent(symbol)}&year=${year}&expiryDate=${encodeURIComponent(expiryFormatted)}&optionType=${optionType}&strikePrice=${encodeURIComponent(strikeFixed)}`,
        `https://www.nseindia.com/api/historical/foCPV?from=${fmtDDMMYYYY(fromDt)}&to=${fmtDDMMYYYY(now)}&instrumentType=OPTSTK&symbol=${encodeURIComponent(symbol)}&year=${year}&expiryDate=${encodeURIComponent(expiryFormatted)}&optionType=${optionType}&strikePrice=${encodeURIComponent(strikeRaw)}`
      ];

      for (const u of urls) {
        const r = await fetch(u, {
          headers: {
            ...BASE_HEADERS,
            Cookie: cookieHeader,
            Referer: "https://www.nseindia.com/report-detail/fo_eq_security"
          },
          signal: AbortSignal.timeout(6500)
        });
        if (r.ok) {
          const json = await r.json();
          if (Array.isArray(json?.data) && json.data.length > 0) {
            return { statusCode: 200, headers: corsHeaders, body: JSON.stringify(json) };
          }
        }
      }
      return { statusCode: 200, headers: corsHeaders, body: JSON.stringify({ data: [] }) };
    }

    // 3) Default: Equity 30-Day Price, Volume & Deliverable Qty (EQ Series)
    const deliveryUrls = [
      `https://www.nseindia.com/api/historicalOR/generateSecurityWiseHistoricalData?from=${fmtDDMMYYYY(fromDt)}&to=${fmtDDMMYYYY(now)}&symbol=${encodeURIComponent(symbol)}&type=priceVolumeDeliverable&series=EQ`,
      `https://www.nseindia.com/api/historical/securityArchives?from=${fmtDDMMYYYY(fromDt)}&to=${fmtDDMMYYYY(now)}&symbol=${encodeURIComponent(symbol)}&dataType=priceVolumeDeliverable&series=EQ`
    ];

    for (const u of deliveryUrls) {
      const r = await fetch(u, {
        headers: {
          ...BASE_HEADERS,
          Cookie: cookieHeader,
          Referer: "https://www.nseindia.com/report-detail/eq_security"
        }
      });
      if (r.ok) {
        const json = await r.json();
        if (Array.isArray(json?.data) && json.data.length > 0) {
          return { statusCode: 200, headers: corsHeaders, body: JSON.stringify(json) };
        }
      }
    }

    return { statusCode: 502, headers: corsHeaders, body: JSON.stringify({ error: "NSE upstream returned empty data" }) };
  } catch (err) {
    return {
      statusCode: 500,
      headers: corsHeaders,
      body: JSON.stringify({ error: err.message || "NSE proxy failed" })
    };
  }
};
