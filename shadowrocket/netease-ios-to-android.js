/**
 * netease-ios-to-android (Shadowrocket)
 * SPDX-License-Identifier: GPL-3.0-only
 *
 * Personal archive only. Do NOT repost to Bilibili, Xiaohongshu, etc., or use commercially.
 * Bind both `http-request` and `http-response` (with `requires-body=1`) to this script.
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

    const MAX_REQ_BODY_LEN = 131072;
    const MAX_RESP_BODY_LEN = 1048576;
    const MAX_B64_LEN = 524288;
    const PENDING_STORE_PREFIX = "netease_uni_sauth_ctx_";
    const PENDING_TTL_MS = 30000;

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

    function getGameProfile(gameId) {
        if (!Object.prototype.hasOwnProperty.call(GAMES, gameId)) return null;
        const profile = GAMES[gameId];
        if (!profile || typeof profile.signKey !== "string" || profile.signKey.length === 0) {
            return null;
        }
        return profile;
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

    function buildSeedJson(payload, profile) {
        const seedPayload = Object.assign({}, payload);
        const stripFields = Array.isArray(profile.stripSeedFields) ? profile.stripSeedFields : [];
        for (let i = 0; i < stripFields.length; i++) {
            delete seedPayload[stripFields[i]];
        }
        return JSON.stringify(seedPayload);
    }

    function extractSignContext(headers, upperMethod, urlMatch) {
        const signKeyName = findHeaderKey(headers, "X-Client-Sign");
        const timeKeyName = findHeaderKey(headers, "X-Gas-Timestamp");
        const nonceKeyName = findHeaderKey(headers, "X-Gas-Nonce");

        const clientSign = signKeyName ? String(headers[signKeyName]) : "";
        if (!HEX_SHA256_RE.test(clientSign)) return null;

        const timestamp = timeKeyName ? String(headers[timeKeyName]) : "";
        const nonce = nonceKeyName ? String(headers[nonceKeyName]) : "";
        const gasSuffix = timestamp.length > 0 && nonce.length > 0 ? "\n" + timestamp + "\n" + nonce : "";
        const signPrefix = upperMethod + urlMatch[1] + (urlMatch[3] || "");

        return {
            signKeyName,
            clientSignLower: clientSign.toLowerCase(),
            signPrefix,
            gasSuffix,
        };
    }

    function validateBasePayload(payload, urlGameId, profile, expectedPlatform) {
        if (!isPlainObject(payload)) return false;
        if (payload.gameid !== urlGameId || payload.platform !== expectedPlatform) return false;
        if (
            Array.isArray(profile.loginChannels) &&
            profile.loginChannels.length > 0 &&
            profile.loginChannels.indexOf(payload.login_channel) === -1
        ) {
            return false;
        }
        if (typeof payload.sdkuid !== "string" || !UID_RE.test(payload.sdkuid)) return false;
        if (typeof payload.sessionid !== "string" || payload.sessionid.length === 0) return false;
        return true;
    }

    function prepareRequest(req, urlMatch) {
        const headers = Object.assign({}, req.headers || {});
        const urlGameId = urlMatch[2];
        const passthrough = {
            body: req.body,
            headers,
            seed: null,
            uid: null,
            gameId: urlGameId,
            origSign: null,
            newSign: null,
        };

        const upperMethod = String(req.method || "").toUpperCase();
        if (upperMethod !== "POST") return passthrough;
        if (
            typeof req.body !== "string" ||
            req.body.length === 0 ||
            req.body.length > MAX_REQ_BODY_LEN ||
            req.body.indexOf("\0") !== -1
        ) {
            return passthrough;
        }

        const profile = getGameProfile(urlGameId);
        if (!profile) return passthrough;

        let payload;
        try {
            payload = JSON.parse(req.body);
        } catch (_) {
            return passthrough;
        }
        if (!validateBasePayload(payload, urlGameId, profile, profile.sourcePlatform)) {
            return passthrough;
        }

        const signCtx = extractSignContext(headers, upperMethod, urlMatch);
        if (!signCtx) return passthrough;

        // Verify the client's original signature before altering any field.
        if (hmacSha256Hex(profile.signKey, signCtx.signPrefix + req.body + signCtx.gasSuffix) !== signCtx.clientSignLower) {
            return passthrough;
        }

        payload.platform = profile.targetPlatform;
        const rewrittenBody = JSON.stringify(payload);
        const rewrittenSign = hmacSha256Hex(profile.signKey, signCtx.signPrefix + rewrittenBody + signCtx.gasSuffix);
        headers[signCtx.signKeyName] = rewrittenSign;

        const contentLenKey = findHeaderKey(headers, "Content-Length");
        if (contentLenKey) {
            headers[contentLenKey] = String(utf8ToBytes(rewrittenBody).length);
        }

        return {
            body: rewrittenBody,
            headers,
            seed: buildSeedJson(payload, profile),
            uid: payload.sdkuid,
            gameId: urlGameId,
            origSign: signCtx.clientSignLower,
            newSign: rewrittenSign,
        };
    }

    function derivePlanFromRewrittenRequest(req, urlMatch) {
        if (!isPlainObject(req) || !isPlainObject(req.headers)) return null;
        const upperMethod = String(req.method || "POST").toUpperCase();
        if (upperMethod !== "POST") return null;
        if (
            typeof req.body !== "string" ||
            req.body.length === 0 ||
            req.body.length > MAX_REQ_BODY_LEN ||
            req.body.indexOf("\0") !== -1
        ) {
            return null;
        }

        const urlGameId = urlMatch[2];
        const profile = getGameProfile(urlGameId);
        if (!profile) return null;

        let payload;
        try {
            payload = JSON.parse(req.body);
        } catch (_) {
            return null;
        }
        if (!validateBasePayload(payload, urlGameId, profile, profile.targetPlatform)) {
            return null;
        }

        const signCtx = extractSignContext(req.headers, upperMethod, urlMatch);
        if (!signCtx) return null;
        if (hmacSha256Hex(profile.signKey, signCtx.signPrefix + req.body + signCtx.gasSuffix) !== signCtx.clientSignLower) {
            return null;
        }

        return {
            seed: buildSeedJson(payload, profile),
            uid: payload.sdkuid,
        };
    }

    function rewriteResponseBody(response, plan) {
        const rawBody = response.body;
        if (!plan || !plan.seed || Number(response.statusCode) !== 200) return rawBody;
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

    function hasPersistentStore() {
        return (
            typeof $persistentStore === "object" &&
            $persistentStore !== null &&
            typeof $persistentStore.read === "function" &&
            typeof $persistentStore.write === "function"
        );
    }

    function writeTransientSlot(key, valueObj) {
        if (!hasPersistentStore()) return;
        try {
            $persistentStore.write(JSON.stringify(valueObj), key);
        } catch (_) {}
    }

    function clearTransientSlot(key) {
        if (!hasPersistentStore()) return;
        try {
            const removed = $persistentStore.write(null, key);
            if (!removed) $persistentStore.write("", key);
        } catch (_) {
            try {
                $persistentStore.write("", key);
            } catch (__) {}
        }
    }

    function consumeTransientSlot(key) {
        if (!hasPersistentStore()) return null;
        let raw = null;
        try {
            raw = $persistentStore.read(key);
        } catch (_) {
            raw = null;
        }
        if (raw !== null && raw !== undefined && raw !== "") {
            clearTransientSlot(key);
        }
        return typeof raw === "string" && raw.length > 0 ? raw : null;
    }

    function handleRequest() {
        if (typeof $request !== "object" || !$request) return doneOnce({});
        const urlMatch = TARGET_URL_RE.exec(String($request.url || ""));
        if (!urlMatch) return doneOnce({});

        const storeKey = PENDING_STORE_PREFIX + urlMatch[2];
        let plan;
        try {
            plan = prepareRequest($request, urlMatch);
        } catch (_) {
            clearTransientSlot(storeKey);
            return doneOnce({});
        }

        if (!plan.seed) {
            clearTransientSlot(storeKey);
            return doneOnce({});
        }

        writeTransientSlot(storeKey, {
            ts: Date.now(),
            gameid: plan.gameId,
            uid: plan.uid,
            origSign: plan.origSign,
            newSign: plan.newSign,
            seed: plan.seed,
        });

        return doneOnce({
            headers: plan.headers,
            body: plan.body,
        });
    }

    function handleResponse() {
        if (typeof $request !== "object" || !$request || typeof $response !== "object" || !$response) {
            return doneOnce({});
        }
        const urlMatch = TARGET_URL_RE.exec(String($request.url || ""));
        if (!urlMatch) return doneOnce({});

        const urlGameId = urlMatch[2];
        const storeKey = PENDING_STORE_PREFIX + urlGameId;
        const rawSlot = consumeTransientSlot(storeKey);

        let plan = null;
        if (rawSlot) {
            try {
                const slot = JSON.parse(rawSlot);
                if (
                    isPlainObject(slot) &&
                    slot.gameid === urlGameId &&
                    typeof slot.uid === "string" &&
                    typeof slot.seed === "string" &&
                    typeof slot.ts === "number" &&
                    Math.abs(Date.now() - slot.ts) <= PENDING_TTL_MS
                ) {
                    let signMatches = true;
                    if (isPlainObject($request.headers)) {
                        const reqSignKey = findHeaderKey($request.headers, "X-Client-Sign");
                        const observed = reqSignKey && typeof $request.headers[reqSignKey] === "string"
                            ? $request.headers[reqSignKey].toLowerCase()
                            : "";
                        if (observed.length > 0) {
                            signMatches = observed === slot.newSign || observed === slot.origSign;
                        }
                    }
                    if (signMatches) {
                        plan = { seed: slot.seed, uid: slot.uid };
                    }
                }
            } catch (_) {
                plan = null;
            }
        }

        if (!plan) {
            try {
                plan = derivePlanFromRewrittenRequest($request, urlMatch);
            } catch (_) {
                plan = null;
            }
        }
        if (!plan) return doneOnce({});

        const statusCode = $response.status !== undefined ? Number($response.status) : Number($response.statusCode);
        let rewrittenBody = $response.body;
        try {
            rewrittenBody = rewriteResponseBody({ statusCode, body: $response.body }, plan);
        } catch (_) {
            return doneOnce({});
        }

        if (typeof rewrittenBody === "string" && rewrittenBody !== $response.body) {
            return doneOnce({ body: rewrittenBody });
        }
        return doneOnce({});
    }

    if (typeof $response === "object" && $response !== null) {
        handleResponse();
    } else {
        handleRequest();
    }
})();
