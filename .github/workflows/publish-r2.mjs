#!/usr/bin/env node
"use strict";

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");

const GITHUB_RAW_PREFIX = "https://raw.githubusercontent.com/Naptila/netease-android/main/";
const MIRROR_PREFIX = (process.env.MIRROR_BASE_URL || "https://dl.naptila.cc/netease/").replace(/\/+$/, "") + "/";
const R2_KEY_PREFIX = (process.env.R2_KEY_PREFIX || "netease/").replace(/^\/+/, "").replace(/\/+$/, "") + "/";

const ARTIFACTS = [
    { rel: "shadowrocket/netease-ios-all-channels.js", contentType: "application/javascript; charset=utf-8", rewriteUrls: false },
    { rel: "shadowrocket/netease-ios-all-channels.sgmodule", contentType: "text/plain; charset=utf-8", rewriteUrls: true },
    { rel: "quantumultx/netease-ios-all-channels.js", contentType: "application/javascript; charset=utf-8", rewriteUrls: false },
    { rel: "quantumultx/netease-ios-all-channels.conf", contentType: "text/plain; charset=utf-8", rewriteUrls: true },
    { rel: "loon/netease-ios-all-channels.js", contentType: "application/javascript; charset=utf-8", rewriteUrls: false },
    { rel: "loon/netease-ios-all-channels.plugin", contentType: "text/plain; charset=utf-8", rewriteUrls: true },
    { rel: "proxypin/netease-ios-all-channels.js", contentType: "application/javascript; charset=utf-8", rewriteUrls: false },
    { rel: "proxypin/netease-ios-all-channels.json", contentType: "application/json; charset=utf-8", rewriteUrls: true },
    { rel: "version.json", contentType: "application/json; charset=utf-8", rewriteUrls: false },
];

function sha256Hex(data) {
    return crypto.createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key, data) {
    return crypto.createHmac("sha256", key).update(data).digest();
}

function encodeRfc3986(str) {
    return encodeURIComponent(str).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

function buildCanonicalUri(bucket, key) {
    const segments = [bucket, ...key.split("/").filter(Boolean)];
    return "/" + segments.map(encodeRfc3986).join("/");
}

function formatAmzDates(date = new Date()) {
    const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
    return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

function collectRecentSemvers(maxCount = 5) {
    const out = [];
    const seen = new Set();
    try {
        const md = fs.readFileSync(path.join(REPO_ROOT, "CHANGELOG.md"), "utf8");
        const re = /^##\s+v(\d+\.\d+\.\d+)\b/gm;
        let m;
        while ((m = re.exec(md)) !== null && out.length < maxCount) {
            if (!seen.has(m[1])) {
                seen.add(m[1]);
                out.push(m[1]);
            }
        }
    } catch (_) {}
    return out;
}

function buildPayloads() {
    const items = [];
    const purgeUrlSet = new Set();
    const recentVers = collectRecentSemvers(5);

    for (const art of ARTIFACTS) {
        const absPath = path.join(REPO_ROOT, art.rel);
        const raw = fs.readFileSync(absPath, "utf8");
        let content = raw;

        if (art.rewriteUrls) {
            if (art.rel.endsWith(".json")) {
                const parsedJson = JSON.parse(raw);
                if (art.rel === "proxypin/netease-ios-all-channels.json") {
                    if (!Array.isArray(parsedJson) || parsedJson.length === 0) {
                        throw new Error(`Expected non-empty array in ${art.rel}`);
                    }
                    for (const entry of parsedJson) {
                        if (typeof entry.enabled !== "boolean" || typeof entry.name !== "string" || typeof entry.url !== "string" || typeof entry.script !== "string") {
                            throw new Error(`Invalid ProxyPin script entry schema in ${art.rel}`);
                        }
                        if (typeof entry.remoteUrl === "string" && entry.remoteUrl.includes(GITHUB_RAW_PREFIX)) {
                            entry.remoteUrl = entry.remoteUrl.split(GITHUB_RAW_PREFIX).join(MIRROR_PREFIX);
                            purgeUrlSet.add(entry.remoteUrl);
                        }
                    }
                }
                content = JSON.stringify(parsedJson, null, 2) + "\n";
                if (!content.includes(MIRROR_PREFIX)) {
                    throw new Error(`Expected mirror URL not found in ${art.rel}`);
                }
            } else {
                content = raw.split(GITHUB_RAW_PREFIX).join(MIRROR_PREFIX);
                if (content.includes(GITHUB_RAW_PREFIX)) {
                    throw new Error(`Unexpected leftover GitHub raw URL in ${art.rel}`);
                }
                if (!content.includes(MIRROR_PREFIX)) {
                    throw new Error(`Expected mirror URL not found in ${art.rel}`);
                }
                const verMatches = content.match(new RegExp(MIRROR_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[^\\s\"',\\\\]+", "g")) || [];
                for (const u of verMatches) purgeUrlSet.add(u);
            }
        } else if (art.rel.endsWith(".json")) {
            JSON.parse(content);
        }

        const key = R2_KEY_PREFIX + art.rel;
        const body = Buffer.from(content, "utf8");
        purgeUrlSet.add(MIRROR_PREFIX + art.rel);
        if (art.rel.endsWith(".js")) {
            for (const ver of recentVers) {
                purgeUrlSet.add(`${MIRROR_PREFIX}${art.rel}?v=${ver}`);
            }
        }
        items.push({ ...art, key, body });
    }

    return { items, purgeUrls: Array.from(purgeUrlSet).sort() };
}

async function putObjectR2({ endpoint, bucket, accessKeyId, secretAccessKey, item }) {
    const endpointUrl = new URL(endpoint);
    const canonicalUri = buildCanonicalUri(bucket, item.key);
    const targetUrl = `${endpointUrl.origin}${canonicalUri}`;
    const host = endpointUrl.host;
    const { amzDate, dateStamp } = formatAmzDates();
    const payloadHash = sha256Hex(item.body);
    const region = "auto";
    const service = "s3";

    const headersToSign = {
        "content-type": item.contentType,
        host,
        "x-amz-content-sha256": payloadHash,
        "x-amz-date": amzDate,
    };

    const sortedKeys = Object.keys(headersToSign).sort();
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${headersToSign[k]}\n`).join("");
    const signedHeaders = sortedKeys.join(";");

    const canonicalRequest = [
        "PUT",
        canonicalUri,
        "",
        canonicalHeaders,
        signedHeaders,
        payloadHash,
    ].join("\n");

    const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
    const stringToSign = [
        "AWS4-HMAC-SHA256",
        amzDate,
        credentialScope,
        sha256Hex(canonicalRequest),
    ].join("\n");

    const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, region);
    const kService = hmacSha256(kRegion, service);
    const kSigning = hmacSha256(kService, "aws4_request");
    const signature = crypto.createHmac("sha256", kSigning).update(stringToSign).digest("hex");

    const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const resp = await fetch(targetUrl, {
        method: "PUT",
        headers: {
            "Content-Type": item.contentType,
            "x-amz-content-sha256": payloadHash,
            "x-amz-date": amzDate,
            Authorization: authorization,
        },
        body: item.body,
    });

    if (!resp.ok) {
        const errText = await resp.text().catch(() => "");
        throw new Error(`R2 PUT ${item.key} failed (HTTP ${resp.status}): ${errText.slice(0, 500)}`);
    }
}

async function purgeCloudflareCache({ apiBase, zoneId, apiToken, urls }) {
    const batchSize = 30;
    for (let i = 0; i < urls.length; i += batchSize) {
        const files = urls.slice(i, i + batchSize);
        const resp = await fetch(`${apiBase.replace(/\/+$/, "")}/zones/${encodeURIComponent(zoneId)}/purge_cache`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${apiToken}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({ files }),
        });
        const text = await resp.text().catch(() => "");
        let parsed = null;
        try { parsed = JSON.parse(text); } catch (_) {}
        if (!resp.ok || !parsed || parsed.success !== true) {
            throw new Error(`Cloudflare cache purge failed (HTTP ${resp.status}): ${text.slice(0, 500)}`);
        }
    }
}

async function main() {
    const dryRun = process.argv.includes("--dry-run");
    const { items, purgeUrls } = buildPayloads();

    if (dryRun) {
        console.log(`[dry-run] Prepared ${items.length} R2 objects:`);
        for (const it of items) {
            console.log(`  PUT ${it.key} (${it.body.length} bytes, ${it.contentType})`);
        }
        console.log(`[dry-run] Would purge ${purgeUrls.length} URLs:`);
        for (const u of purgeUrls) console.log(`  ${u}`);
        return;
    }

    const accountId = String(process.env.R2_ACCOUNT_ID || "").trim();
    const bucket = String(process.env.R2_BUCKET || "").trim();
    const accessKeyId = String(process.env.R2_ACCESS_KEY_ID || "").trim();
    const secretAccessKey = String(process.env.R2_SECRET_ACCESS_KEY || "").trim();

    const missing = [];
    if (!accountId) missing.push("R2_ACCOUNT_ID");
    if (!bucket) missing.push("R2_BUCKET");
    if (!accessKeyId) missing.push("R2_ACCESS_KEY_ID");
    if (!secretAccessKey) missing.push("R2_SECRET_ACCESS_KEY");
    if (missing.length > 0) {
        throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
    }

    const endpoint = String(process.env.R2_ENDPOINT || `https://${accountId}.r2.cloudflarestorage.com`).trim();
    console.log(`Uploading ${items.length} mirror files to R2 bucket "${bucket}"...`);

    for (const item of items) {
        await putObjectR2({ endpoint, bucket, accessKeyId, secretAccessKey, item });
        console.log(`  [OK] ${item.key} (${item.body.length} bytes)`);
    }

    const zoneId = String(process.env.CF_ZONE_ID || "").trim();
    const purgeToken = String(process.env.CF_PURGE_API_TOKEN || "").trim();
    if (zoneId && purgeToken) {
        const apiBase = String(process.env.CF_API_BASE || "https://api.cloudflare.com/client/v4").trim();
        await purgeCloudflareCache({ apiBase, zoneId, apiToken: purgeToken, urls: purgeUrls });
        console.log(`Purged ${purgeUrls.length} Cloudflare CDN URLs.`);
    } else {
        console.log("CF_ZONE_ID or CF_PURGE_API_TOKEN not set; skipping Cloudflare cache purge.");
    }
}

main().catch((err) => {
    console.error(err && err.stack ? err.stack : String(err));
    process.exit(1);
});
