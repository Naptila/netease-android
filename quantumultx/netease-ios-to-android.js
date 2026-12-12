/**
 * netease-ios-to-android (Quantumult X)
 * SPDX-License-Identifier: GPL-3.0-only
 *
 * Personal archive only. Do NOT repost to Bilibili, Xiaohongshu, etc., or use commercially.
 * Bind with `script-analyze-echo-response`.
 */
(() => {
    "use strict";

    // Game profile table keyed by `gameid`.
    const GAMES = {
        ma75: {
            signKey: "lM8jwFDFbrbKABNJr3IAKZHyavfDQfHu",
            sourcePlatform: "ios",
            targetPlatform: "ad",
            loginChannels: ["netease"],
            stripSeedFields: ["hostid", "sdklog"],
        },
        g66: {
            signKey: "-BQb6RCHHhYI1ADS6pJigOehE-sITVya",
            sourcePlatform: "ios",
            targetPlatform: "ad",
            loginChannels: ["netease"],
            stripSeedFields: ["hostid", "sdklog"],
        },
        g58: {
            signKey: "tgzI_qde-CVPfPrngG4dyNSDNwRIvtnD",
            sourcePlatform: "ios",
            targetPlatform: "ad",
            loginChannels: ["netease"],
            stripSeedFields: ["hostid", "sdklog"],
        },
    };

    const TARGET_URL_RE = /^https:\/\/mgbsdk\.matrix\.netease\.com(\/([a-z0-9_]+)\/sdk\/uni_sauth)(\?[^#]*)?$/;
    const UID_RE = /^[A-Za-z0-9_-]{1,256}$/;
    const HEX_SHA256_RE = /^[a-fA-F0-9]{64}$/;
    const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
    const HOP_HEADER_RE = /^(?:content-length|content-encoding|transfer-encoding|connection)$/i;
    const FORWARD_STRIP_HEADER_RE = /^(?:content-length|content-encoding|transfer-encoding|connection|x-requested-with)$/i;

    const MAX_REQ_BODY_LEN = 131072;
    const MAX_RESP_BODY_LEN = 1048576;
    const MAX_B64_LEN = 524288;

    const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const SHA256_INIT = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];
    const SHA256_K = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    const HTTP_REASON = {
        200: "OK",
        204: "No Content",
        400: "Bad Request",
        401: "Unauthorized",
        403: "Forbidden",
        404: "Not Found",
        429: "Too Many Requests",
        500: "Internal Server Error",
        502: "Bad Gateway",
        503: "Service Unavailable",
        504: "Gateway Timeout",
    };

    let settled = false;

    function doneOnce(payload) {
        if (settled) return;
        settled = true;
        $done(payload);
    }

    function isPlainObject(value) {
        return value !== null && typeof value === "object" && !Array.isArray(value);
    }

    function findHeaderKey(headers, targetName) {
        const lower = targetName.toLowerCase();
        return Object.keys(headers).find((key) => key.toLowerCase() === lower);
    }

    function utf8ToBytes(str) {
        const encoded = encodeURIComponent(str);
        const out = [];
        for (let i = 0; i < encoded.length; i++) {
            if (encoded[i] === "%") {
                out.push(parseInt(encoded.slice(i + 1, i + 3), 16));
                i += 2;
            } else {
                out.push(encoded.charCodeAt(i));
            }
        }
        return out;
    }

    function rotr32(value, shift) {
        return (value >>> shift) | (value << (32 - shift));
    }

    function sha256Bytes(messageBytes) {
        const padded = messageBytes.slice();
        const bitLen = padded.length * 8;
        padded.push(0x80);
        while (padded.length % 64 !== 56) padded.push(0);

        const highBits = Math.floor(bitLen / 0x100000000);
        const lowBits = bitLen >>> 0;
        for (let i = 3; i >= 0; i--) padded.push((highBits >>> (i * 8)) & 0xff);
        for (let i = 3; i >= 0; i--) padded.push((lowBits >>> (i * 8)) & 0xff);

        const state = SHA256_INIT.slice();
        const schedule = new Array(64);

        for (let offset = 0; offset < padded.length; offset += 64) {
            for (let i = 0; i < 16; i++) {
                const base = offset + i * 4;
                schedule[i] =
                    (padded[base] << 24) |
                    (padded[base + 1] << 16) |
                    (padded[base + 2] << 8) |
                    padded[base + 3];
            }
            for (let i = 16; i < 64; i++) {
                const w15 = schedule[i - 15];
                const w2 = schedule[i - 2];
                const s0 = rotr32(w15, 7) ^ rotr32(w15, 18) ^ (w15 >>> 3);
                const s1 = rotr32(w2, 17) ^ rotr32(w2, 19) ^ (w2 >>> 10);
                schedule[i] = (schedule[i - 16] + s0 + schedule[i - 7] + s1) | 0;
            }

            let [a, b, c, d, e, f, g, h] = state;
            for (let i = 0; i < 64; i++) {
                const sum1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
                const ch = (e & f) ^ (~e & g);
                const temp1 = (h + sum1 + ch + SHA256_K[i] + schedule[i]) | 0;
                const sum0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
                const maj = (a & b) ^ (a & c) ^ (b & c);
                const temp2 = (sum0 + maj) | 0;

                h = g;
                g = f;
                f = e;
                e = (d + temp1) | 0;
                d = c;
                c = b;
                b = a;
                a = (temp1 + temp2) | 0;
            }

            state[0] = (state[0] + a) | 0;
            state[1] = (state[1] + b) | 0;
            state[2] = (state[2] + c) | 0;
            state[3] = (state[3] + d) | 0;
            state[4] = (state[4] + e) | 0;
            state[5] = (state[5] + f) | 0;
            state[6] = (state[6] + g) | 0;
            state[7] = (state[7] + h) | 0;
        }

        const digest = [];
        for (let i = 0; i < 8; i++) {
            const word = state[i];
            digest.push((word >>> 24) & 0xff, (word >>> 16) & 0xff, (word >>> 8) & 0xff, word & 0xff);
        }
        return digest;
    }

    function hmacSha256Hex(keyStr, messageStr) {
        let keyBytes = utf8ToBytes(keyStr);
        if (keyBytes.length > 64) keyBytes = sha256Bytes(keyBytes);
        while (keyBytes.length < 64) keyBytes.push(0);

        const ipad = new Array(64);
        const opad = new Array(64);
        for (let i = 0; i < 64; i++) {
            ipad[i] = keyBytes[i] ^ 0x36;
            opad[i] = keyBytes[i] ^ 0x5c;
        }

        const innerDigest = sha256Bytes(ipad.concat(utf8ToBytes(messageStr)));
        const outerDigest = sha256Bytes(opad.concat(innerDigest));
        return outerDigest.map((byte) => (byte < 16 ? "0" : "") + byte.toString(16)).join("");
    }

    function base64EncodeUtf8(str) {
        const bytes = utf8ToBytes(str);
        let result = "";
        for (let i = 0; i < bytes.length; i += 3) {
            const chunk = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
            result +=
                B64_ALPHABET[(chunk >>> 18) & 63] +
                B64_ALPHABET[(chunk >>> 12) & 63] +
                (i + 1 < bytes.length ? B64_ALPHABET[(chunk >>> 6) & 63] : "=") +
                (i + 2 < bytes.length ? B64_ALPHABET[chunk & 63] : "=");
        }
        return result;
    }

    function base64DecodeUtf8(b64) {
        if (typeof b64 !== "string" || b64.length === 0 || b64.length > MAX_B64_LEN || !BASE64_RE.test(b64)) {
            throw new Error("invalid_base64");
        }
        let percentEncoded = "";
        for (let i = 0; i < b64.length; i += 4) {
            const c0 = B64_ALPHABET.indexOf(b64[i]);
            const c1 = B64_ALPHABET.indexOf(b64[i + 1]);
            const c2 = b64[i + 2] === "=" ? 0 : B64_ALPHABET.indexOf(b64[i + 2]);
            const c3 = b64[i + 3] === "=" ? 0 : B64_ALPHABET.indexOf(b64[i + 3]);
            const chunk = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
            const validBytes = b64[i + 2] === "=" ? 1 : b64[i + 3] === "=" ? 2 : 3;

            for (let j = 0; j < validBytes; j++) {
                const byte = (chunk >>> (16 - j * 8)) & 0xff;
                percentEncoded += "%" + (byte < 16 ? "0" : "") + byte.toString(16);
            }
        }
        return decodeURIComponent(percentEncoded);
    }

    function prepareRequest(req, urlMatch) {
        const headers = Object.assign({}, req.headers || {});
        const passthrough = { body: req.body, headers, seed: null, uid: null };

        const rawMethod = String(req.method || "");
        if (rawMethod.toUpperCase() !== "POST") return passthrough;
        if (
            typeof req.body !== "string" ||
            req.body.length === 0 ||
            req.body.length > MAX_REQ_BODY_LEN ||
            req.body.indexOf("\0") !== -1
        ) {
            return passthrough;
        }

        const urlGameId = urlMatch[2];
        const profile = Object.prototype.hasOwnProperty.call(GAMES, urlGameId) ? GAMES[urlGameId] : null;
        if (!profile || typeof profile.signKey !== "string" || profile.signKey.length === 0) {
            return passthrough;
        }

        let payload;
        try {
            payload = JSON.parse(req.body);
        } catch (_) {
            return passthrough;
        }
        if (!isPlainObject(payload)) return passthrough;
        if (payload.gameid !== urlGameId || payload.platform !== profile.sourcePlatform) {
            return passthrough;
        }
        if (
            Array.isArray(profile.loginChannels) &&
            profile.loginChannels.length > 0 &&
            profile.loginChannels.indexOf(payload.login_channel) === -1
        ) {
            return passthrough;
        }
        if (typeof payload.sdkuid !== "string" || !UID_RE.test(payload.sdkuid)) {
            return passthrough;
        }
        if (typeof payload.sessionid !== "string" || payload.sessionid.length === 0) {
            return passthrough;
        }

        const signKeyName = findHeaderKey(headers, "X-Client-Sign");
        const timeKeyName = findHeaderKey(headers, "X-Gas-Timestamp");
        const nonceKeyName = findHeaderKey(headers, "X-Gas-Nonce");

        const clientSign = signKeyName ? String(headers[signKeyName]) : "";
        if (!HEX_SHA256_RE.test(clientSign)) return passthrough;

        const timestamp = timeKeyName ? String(headers[timeKeyName]) : "";
        const nonce = nonceKeyName ? String(headers[nonceKeyName]) : "";
        const gasSuffix = timestamp.length > 0 && nonce.length > 0 ? "\n" + timestamp + "\n" + nonce : "";
        const signPrefix = rawMethod + urlMatch[1] + (urlMatch[3] || "");

        // Verify the client's original signature before altering any field.
        if (hmacSha256Hex(profile.signKey, signPrefix + req.body + gasSuffix) !== clientSign.toLowerCase()) {
            return passthrough;
        }

        payload.platform = profile.targetPlatform;
        const rewrittenBody = JSON.stringify(payload);
        headers[signKeyName] = hmacSha256Hex(profile.signKey, signPrefix + rewrittenBody + gasSuffix);

        // Build local seed without transport-only fields.
        const seedPayload = Object.assign({}, payload);
        const stripFields = Array.isArray(profile.stripSeedFields) ? profile.stripSeedFields : [];
        for (let i = 0; i < stripFields.length; i++) {
            delete seedPayload[stripFields[i]];
        }

        return {
            body: rewrittenBody,
            headers,
            seed: JSON.stringify(seedPayload),
            uid: payload.sdkuid,
        };
    }

    function rewriteResponseBody(response, plan) {
        const rawBody = response.body;
        if (!plan.seed || Number(response.statusCode) !== 200) return rawBody;
        if (typeof rawBody !== "string" || rawBody.length === 0 || rawBody.length > MAX_RESP_BODY_LEN) {
            return rawBody;
        }

        let respObj;
        try {
            respObj = JSON.parse(rawBody);
        } catch (_) {
            return rawBody;
        }
        if (!isPlainObject(respObj) || (respObj.code !== 200 && respObj.code !== "200")) {
            return rawBody;
        }

        let loginObj;
        try {
            loginObj = JSON.parse(base64DecodeUtf8(respObj.unisdk_login_json));
        } catch (_) {
            return rawBody;
        }
        if (!isPlainObject(loginObj) || typeof loginObj.sdkuid !== "string" || loginObj.sdkuid !== plan.uid) {
            return rawBody;
        }

        let props = loginObj.props;
        let propsEncodedAsString = false;
        if (props === undefined || props === null) {
            props = {};
        } else if (typeof props === "string") {
            propsEncodedAsString = true;
            try {
                props = JSON.parse(props);
            } catch (_) {
                return rawBody;
            }
        }
        if (!isPlainObject(props)) return rawBody;

        // Remove existing case-insensitive key variants before writing.
        for (const key of Object.keys(props)) {
            if (key.toUpperCase() === "SAUTH_JSON") {
                delete props[key];
            }
        }
        props.SAUTH_JSON = plan.seed;

        loginObj.props = propsEncodedAsString ? JSON.stringify(props) : props;
        respObj.unisdk_login_json = base64EncodeUtf8(JSON.stringify(loginObj));
        return JSON.stringify(respObj);
    }

    function failGateway() {
        doneOnce({
            status: "HTTP/1.1 502 Bad Gateway",
            headers: { "Content-Type": "application/json; charset=utf-8" },
            body: '{"error":"qx_uni_sauth_forward_failed"}',
        });
    }

    function sendEchoResponse(upstream, bodyText) {
        const code = Number(upstream.statusCode);
        if (!Number.isInteger(code) || code < 100 || code > 599) {
            return failGateway();
        }

        const headers = Object.assign({}, upstream.headers || {});
        for (const key of Object.keys(headers)) {
            if (HOP_HEADER_RE.test(key)) delete headers[key];
        }

        const reason = HTTP_REASON[code] || "Forwarded";
        const echo = {
            status: "HTTP/1.1 " + code + " " + reason,
            headers,
        };
        if (typeof bodyText === "string") {
            echo.body = bodyText;
        } else if (upstream.bodyBytes !== undefined) {
            echo.bodyBytes = upstream.bodyBytes;
        } else {
            echo.body = "";
        }
        doneOnce(echo);
    }

    async function main() {
        if (typeof $request !== "object" || !$request) return doneOnce({});

        const urlMatch = TARGET_URL_RE.exec(String($request.url || ""));
        if (!urlMatch) return doneOnce({});
        if (typeof $task !== "object" || !$task || typeof $task.fetch !== "function") {
            return failGateway();
        }

        let plan;
        try {
            plan = prepareRequest($request, urlMatch);
        } catch (_) {
            plan = {
                body: $request.body,
                headers: Object.assign({}, $request.headers || {}),
                seed: null,
                uid: null,
            };
        }

        const forwardHeaders = Object.assign({}, plan.headers);
        for (const key of Object.keys(forwardHeaders)) {
            if (FORWARD_STRIP_HEADER_RE.test(key)) delete forwardHeaders[key];
        }
        // Mark the subrequest as originating from Quantumult X so rewrite rules are not re-triggered.
        forwardHeaders["X-Requested-With"] = "Quantumult";

        const fetchReq = {
            url: $request.url,
            method: $request.method,
            headers: forwardHeaders,
            opts: {
                redirection: false,
                "skip-cert-verify": false,
                "auto-cookie": false,
            },
        };
        if (typeof plan.body === "string") {
            fetchReq.body = plan.body;
        } else if ($request.bodyBytes !== undefined) {
            fetchReq.bodyBytes = $request.bodyBytes;
        }

        let upstream;
        try {
            upstream = await $task.fetch(fetchReq);
        } catch (_) {
            return failGateway();
        }

        let finalBody = upstream.body;
        try {
            finalBody = rewriteResponseBody(upstream, plan);
        } catch (_) {
            finalBody = upstream.body;
        }
        sendEchoResponse(upstream, finalBody);
    }

    main().catch(() => failGateway());
})();
