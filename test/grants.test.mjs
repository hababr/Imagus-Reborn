import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

const grantsCode = fs.readFileSync(new URL("../src/common/grants.js", import.meta.url), "utf8");
const serviceCode = fs.readFileSync(new URL("../src/background/service.js", import.meta.url), "utf8");
const keybindingsCode = fs.readFileSync(new URL("../src/common/keybindings.js", import.meta.url), "utf8");
const legacyKeysCode = fs.readFileSync(new URL("../src/common/keybindings-legacy.js", import.meta.url), "utf8");
const defaults = JSON.parse(fs.readFileSync(new URL("../src/data/defaults.json", import.meta.url), "utf8"));
const plain = value => JSON.parse(JSON.stringify(value));

const { Grants } = (() => {
    const context = vm.createContext({ URL, RegExp });
    vm.runInContext(grantsCode, context, { filename: "src/common/grants.js" });
    return context;
})();

test("plain grant rules match host boundaries instead of URL substrings (#164)", () => {
    const blockX = { op: "!", url: "x.com/" };
    assert.equal(Grants.matches("https://x.com/home", blockX), true);
    assert.equal(Grants.matches("https://mobile.x.com/search?q=test", blockX), true);
    assert.equal(Grants.matches("http://x.com", blockX), true);
    assert.equal(Grants.matches("https://yandex.com/images", blockX), false);
    assert.equal(Grants.matches("https://notx.com/", blockX), false);
    assert.equal(Grants.matches("https://x.com.evil.example/", blockX), false);
    assert.equal(Grants.matches("https://example.com/?next=https://x.com/", blockX), false);
});

test("grant rules can include an explicit scheme and path prefix", () => {
    const httpsRule = { op: "!", url: "https://x.com/" };
    assert.equal(Grants.matches("https://x.com/home", httpsRule), true);
    assert.equal(Grants.matches("http://x.com/home", httpsRule), false);

    const pathRule = { op: "!", url: "example.com/private" };
    assert.equal(Grants.matches("https://www.example.com/private", pathRule), true);
    assert.equal(Grants.matches("https://www.example.com/private/photo.jpg", pathRule), true);
    assert.equal(Grants.matches("https://www.example.com/privateer", pathRule), false);
    assert.equal(Grants.matches("https://www.example.com/public/private", pathRule), false);

    const slashPathRule = { op: "!", url: "example.com/private/" };
    assert.equal(Grants.matches("https://example.com/private/a", slashPathRule), true);
    assert.equal(Grants.matches("https://example.com/private", slashPathRule), false);
});

test("grant rules support opaque and blob URL schemes", () => {
    assert.equal(Grants.matches("data:text/plain,hello", { op: "!", url: "data:" }), true);
    assert.equal(Grants.matches("data:text/plain,hello", { op: "!", url: "data:text/plain" }), true);
    assert.equal(Grants.matches("data:text/html,hello", { op: "!", url: "data:text/plain" }), false);
    assert.equal(Grants.matches("blob:https://example.com/1234", { op: "!", url: "blob:" }), true);
    assert.equal(Grants.matches("blob:https://example.com/1234", { op: "!", url: "blob:https://example.com/" }), true);
    assert.equal(Grants.matches("blob:https://other.example/1234", { op: "!", url: "blob:https://example.com/" }), false);
    assert.equal(Grants.matches("about:blank", { op: "!", url: "about:" }), true);
});

test("wildcards, regex rules, and malformed rules keep working safely", () => {
    assert.equal(Grants.matches("https://anything.example/", { op: "!", url: "*" }), true);
    assert.equal(Grants.matches("https://www.example.com/a", { op: "!!", url: "^https?://www\\.example\\.com/" }), true);
    assert.equal(Grants.matches("https://www.example.com/a", { op: "!!", url: /^https?:\/\/other\./i }), false);
    assert.equal(Grants.matches("not a url", { op: "!", url: "example.com/" }), false);
    assert.equal(Grants.matches("https://example.com/", { op: "!", url: "not a host" }), false);
    assert.equal(Grants.matches("https://example.com/", { op: "!!", url: "(" }), false);
});

test("service worker grants block only matching hosts and preserve rule order", async () => {
    const context = await loadServiceWorker();
    context.cachedPrefs = { grants: [{ op: "!", url: "x.com/" }] };
    assert.equal(context.grantsIsBlocked("https://x.com/home"), true);
    assert.equal(context.grantsIsBlocked("https://mobile.x.com/home"), true);
    assert.equal(context.grantsIsBlocked("https://yandex.com/images"), false);

    context.cachedPrefs = {
        grants: [
            { op: "!", url: "*" },
            { op: "~", url: "https://imgur.com/" },
        ],
    };
    assert.equal(context.grantsIsBlocked("https://example.com/"), true);
    assert.equal(context.grantsIsBlocked("https://imgur.com/a/abc"), false);
    assert.equal(context.grantsIsBlocked("https://yandex.com/images"), true);

    context.cachedPrefs = {
        grants: [
            { op: "~", url: "example.com/" },
            { op: "!", url: "example.com/private" },
        ],
    };
    assert.equal(context.grantsIsBlocked("https://example.com/public"), false);
    assert.equal(context.grantsIsBlocked("https://example.com/private/a"), true);

    context.cachedPrefs = {
        grants: [
            { op: "!", url: "https://x.com/" },
            { op: "!!", url: /^https?:\/\/www\.example\.com\/private/i },
        ],
    };
    assert.equal(context.grantsIsBlocked("http://x.com/home"), false);
    assert.equal(context.grantsIsBlocked("https://www.example.com/private/1"), true);
    assert.equal(context.grantsIsBlocked("https://www.example.com/public"), false);
});

test("grantUrlAdd skips URLs already in grantUrls", async () => {
    const context = await loadServiceWorker();
    let writes = 0;
    let deinitQueries = 0;

    context.chrome.storage.local.get = async keys => ({
        grantUrls: JSON.stringify([{ op: "!", url: "https://example.com/image.jpg" }]),
    });
    context.chrome.storage.local.set = async () => {
        ++writes;
    };
    context.chrome.tabs.query = async () => {
        ++deinitQueries;
        return [];
    };

    await context.grantUrlAdd("!:https://example.com/image.jpg");
    assert.equal(writes, 0);
    assert.equal(deinitQueries, 0);

    await context.grantUrlAdd("!!:^https://example\\\\.com/image");
    assert.equal(writes, 1);
});

async function loadServiceWorker() {
    const noop = () => {};
    const event = { addListener: noop, removeListener: noop, hasListener: () => false };
    const chrome = {
        runtime: {
            getManifest: () => ({ name: "Imagus Reborn", version: "test" }),
            getURL: path => `chrome-extension://test/${path}`,
            getPlatformInfo: async () => ({ os: "linux" }),
            onMessage: event, onMessageExternal: event, onUserScriptConnect: event, onUserScriptMessage: event,
            onInstalled: event, onStartup: event, onConnect: event, onSuspend: event,
            sendMessage: async () => ({}), openOptionsPage: async () => {},
        },
        storage: {
            local: { get: async () => ({}), set: async () => {}, remove: async () => {} },
            session: { get: async () => ({}), set: async () => {}, remove: async () => {} },
            onChanged: event,
        },
        tabs: {
            onRemoved: event, onUpdated: event, onActivated: event,
            query: async () => [], sendMessage: async () => {}, create: async () => ({}),
            get: async () => ({ url: "https://example.com" }), update: async () => {},
        },
        action: { setTitle: noop, setBadgeText: noop, setBadgeBackgroundColor: noop, setBadgeTextColor: noop, onClicked: event },
        contextMenus: { create: async () => {}, remove: async () => {}, onClicked: event },
        i18n: { getMessage: key => key },
        extension: {},
        userScripts: { register: async () => {}, unregister: async () => {}, configureWorld: async () => {} },
        alarms: { onAlarm: event, get: async () => null, create: async () => {} },
        downloads: { onChanged: event, onDeterminingFilename: event, download: async () => {}, cancel: async () => {}, erase: async () => {} },
        history: { addUrl: async () => {}, getVisits: async () => [] },
        windows: { create: async () => ({}) },
    };
    const context = vm.createContext({
        chrome, console, URL, RegExp, navigator: { userAgent: "Chrome" },
        setTimeout: () => 0, clearTimeout: noop, setInterval: () => 0, clearInterval: noop,
        fetch: async () => ({
            text: async () => JSON.stringify(defaults),
            json: async () => plain(defaults),
        }),
    });
    vm.runInContext(keybindingsCode, context, { filename: "src/common/keybindings.js" });
    vm.runInContext(legacyKeysCode, context, { filename: "src/common/keybindings-legacy.js" });
    vm.runInContext(grantsCode, context, { filename: "src/common/grants.js" });
    vm.runInContext(serviceCode, context, { filename: "src/background/service.js" });
    await new Promise(resolve => setImmediate(resolve));
    return context;
}
