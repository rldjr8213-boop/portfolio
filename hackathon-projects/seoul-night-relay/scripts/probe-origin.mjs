#!/usr/bin/env node
/**
 * Local reachability check for the Seoul Open API.
 * Uses only the public `sample` key. Never reads SEOUL_OPENAPI_KEY.
 *
 * The shared box often hijacks DNS for openapi.seoul.go.kr to 198.18.0.1,
 * which makes a naive curl fail. This script resolves the real A record
 * via DNS-over-HTTPS and probes with --resolve.
 */
import { execFileSync } from "node:child_process";

const HOST = "openapi.seoul.go.kr";

async function resolveA() {
  const url = `https://cloudflare-dns.com/dns-query?name=${HOST}&type=A`;
  const res = await fetch(url, { headers: { Accept: "application/dns-json" } });
  const data = await res.json();
  const ip = (data.Answer || []).find((row) => row.type === 1)?.data;
  if (!ip) throw new Error("No A record for " + HOST);
  return ip;
}

function curl(label, args) {
  try {
    const out = execFileSync("curl", ["-sS", "-m", "15", "--connect-timeout", "8", "-o", "/tmp/seoul-probe-body", "-w",
      "http_code=%{http_code} ip=%{remote_ip} port=%{remote_port} time=%{time_total} size=%{size_download}",
      ...args], { encoding: "utf8" });
    console.log(`${label}: ${out}`);
  } catch (error) {
    console.log(`${label}: FAIL ${error.message}`);
  }
}

const ip = await resolveA();
console.log(`Resolved ${HOST} -> ${ip} (via DoH; system DNS may differ)`);
curl("http :8088 sample citydata_ppltn", ["--resolve", `${HOST}:8088:${ip}`, `http://${HOST}:8088/sample/json/citydata_ppltn/1/5/POI009`]);
curl("https :443 sample citydata_ppltn", ["-k", "--resolve", `${HOST}:443:${ip}`, `https://${HOST}/sample/json/citydata_ppltn/1/5/POI009`]);
curl("http :80 sample citydata_ppltn", ["--resolve", `${HOST}:80:${ip}`, `http://${HOST}/sample/json/citydata_ppltn/1/5/POI009`]);
