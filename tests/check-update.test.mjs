import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Script } from "node:vm";

// Run the actual panel handlers with shared storage and no network access.
function createPanel(platform, getVersion) {
    const path = new URL(`../${platform}/netease-ios-all-channels.js`, import.meta.url);
    const script = new Script(readFileSync(path, "utf8"), { filename: path.pathname });
    const session = {};
    const read = key => session[key];
    const write = (value, key) => { session[key] = value; return true; };
    const fetch = async () => {
        const data = await getVersion();
        const body = JSON.stringify(data);
        const status = data ? 200 : 503;
        return { status, statusCode: status, body, text: () => body };
    };

    async function request(path) {
        const req = { url: "https://mgbsdk.matrix.netease.com/netease-panel/api/" + path };
        if (platform === "proxypin") {
            const context = { fetch };
            script.runInNewContext(context);
            const result = await context.onResponse({ session }, req, {});
            return JSON.parse(result.body);
        }
        const result = await new Promise((resolve, reject) => {
            script.runInNewContext({
                $request: req, $done: resolve,
                $prefs: { valueForKey: read, setValueForKey: write },
                $persistentStore: { read, write },
                $task: { fetch },
                $httpClient: { get: (_, cb) => fetch().then(r => cb(null, r, r.body), reject) },
            });
        });
        return JSON.parse((result.response || result).body);
    }
    return { request, state: () => JSON.parse(session.netease_ios_all_channels) };
}

for (const platform of ["loon", "proxypin", "quantumultx", "shadowrocket"]) {
    test(`${platform}: checking for updates preserves concurrent panel changes`, async () => {
        const version = "99.0.0";
        let calls = 0;
        const panel = createPanel(platform, async () => {
            calls++;
            await panel.request("dismiss_update?game=h55&v=" + version);
            return { version, notifyVersion: version };
        });
        const result = await panel.request("check_update");
        assert.equal(result.version, version);
        assert.equal(panel.state().panelGame, "h55");
        assert.equal(panel.state().dismissedNotifyVersion, version);
        assert.equal(result.hasUpdate, false);
        assert.equal((await panel.request("check_update")).version, version);
        assert.equal(calls, 1, "automatic checks should reuse the cache");
        assert.equal((await panel.request("check_update?force=1")).hasUpdate, true);
        assert.equal(calls, 2, "manual checks should bypass the cache");
    });

    test(`${platform}: a failed first check preserves the new panel selection`, async () => {
        const panel = createPanel(platform, async () => {
            await panel.request("status?game=h55");
            return null;
        });
        const result = await panel.request("check_update");
        assert.equal(panel.state().panelGame, "h55");
        assert.equal(panel.state().lastSeenVersion, result.currentVersion);
        assert.equal(panel.state().updateCache, null);
    });

    test(`${platform}: a slow automatic check cannot roll back a newer manual check`, async () => {
        let calls = 0;
        const panel = createPanel(platform, async () => {
            if (++calls === 1) {
                await panel.request("check_update?force=1");
                return { version: "99.0.0" };
            }
            return { version: "99.0.1" };
        });
        const result = await panel.request("check_update");
        assert.equal(calls, 2);
        assert.equal(result.version, "99.0.1");
        assert.equal(panel.state().updateCache.data.version, "99.0.1");
    });
}
