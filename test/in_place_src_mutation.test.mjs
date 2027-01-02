import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

const contentSource = fs.readFileSync(new URL("../src/content/content.js", import.meta.url), "utf8");

function extractMethod(name) {
    const startMarker = `\n        ${name}: function `;
    const start = contentSource.indexOf(startMarker);
    assert.notEqual(start, -1, `Could not find ${name} in src/content/content.js`);
    const endMarker = "\n        },";
    const end = contentSource.indexOf(endMarker, start + startMarker.length);
    assert.notEqual(end, -1, `Could not find end of ${name}`);
    return contentSource.slice(start + `\n        ${name}: `.length, end + "\n        }".length);
}

class FakeHTMLElement {
    constructor(localName, props = {}) {
        this.nodeType = 1;
        this.localName = localName;
        this.style = { backgroundImage: "", cursor: "", outline: "" };
        this.attributes = {};
        this.parentNode = null;
        this.childElementCount = 0;
        this.naturalWidth = 1024;
        this.naturalHeight = 1024;
        this.offsetWidth = 200;
        this.offsetHeight = 200;
        this.clientWidth = 200;
        this.clientHeight = 200;
        Object.assign(this, props);
    }
    hasAttribute(name) {
        return Boolean(this[name]);
    }
    getAttribute(name) {
        return this[name] ?? null;
    }
    getBoundingClientRect() {
        return { left: 0, top: 0, right: 200, bottom: 200 };
    }
    querySelectorAll() {
        return [];
    }
}

function createHarness() {
    const body = new FakeHTMLElement("body");
    const observed = [];
    const loaded = [];
    const imgRule = {
        id: 0,
        name: "direct-image",
        img: /^([^?#]+\.(?:png|jpg|webp))$/i,
        to: "$1",
    };

    const win = {
        HTMLElement: FakeHTMLElement,
        location: { href: "https://app.local/view" },
        getComputedStyle: () => ({ position: "static", overflowX: "visible", overflowY: "visible", display: "block" }),
        addEventListener: () => {},
        removeEventListener: () => {},
    };
    const doc = { body };
    const cfg = {
        hz: { debugRules: false, history: false, preload: 0, waitHide: 0, delay: 0, actTrigger: "1", markOnHovered: false },
        sieve: [imgRule],
    };

    let currentElementsAtPoint = [];
    const PVI = {
        rgxHTTPs: /^https?:\/\//,
        HLP: { href: "" },
        TRG: null,
        SRC: null,
        DIV: null,
        state: 0,
        hideTime: 0,
        fireHide: false,
        iFrame: false,
        timers: {},
        anim: { css: "", maxDelay: 0 },
        lastTRGStyle: { outline: null, cursor: null },
        stack: {},
        normalizeURL: u => u,
        listen_attr_changes: node => observed.push(node),
        getImages: () => null,
        replace: (_rule, _url, fullUrl) => fullUrl,
        isEnlargeable: () => true,
        prepareCaption: () => {},
        hide: () => {},
        showHVR: () => {},
        load: src => loaded.push(src),
        m_move: () => {},
    };

    const ctx = vm.createContext({
        win,
        doc,
        cfg,
        PVI,
        rgxHash: /#.*$/,
        rgxIsSVG: /\.svg(?:$|\?)/i,
        topWinW: 1920,
        topWinH: 1080,
        isFrozen: false,
        enableUntilPageReload: () => false,
        isDisabled: () => false,
        isUrlIgnored: () => false,
        savePointerPos: () => {},
        getElementsFromPoint: () => currentElementsAtPoint,
        clearTimeout: () => {},
        clearInterval: () => {},
        setTimeout: () => 1,
        console,
        Date,
    });

    PVI.clearNode = vm.runInContext(`(${extractMethod("clearNode")})`, ctx);
    PVI.resetNode = vm.runInContext(`(${extractMethod("resetNode")})`, ctx);
    PVI.find = vm.runInContext(`(${extractMethod("find")})`, ctx);
    PVI.m_over = vm.runInContext(`(${extractMethod("m_over")})`, ctx);

    return {
        body,
        PVI,
        loaded,
        setElementsAtPoint(els) {
            currentElementsAtPoint = els;
        },
    };
}

test("PVI.find does not stamp stale href expando onto <img> when src mutates in-place (#216)", () => {
    const { body, PVI, setElementsAtPoint } = createHarness();
    const img = new FakeHTMLElement("img", {
        src: "https://app.local/output/first.png",
        currentSrc: "https://app.local/output/first.png",
        parentNode: body,
    });
    setElementsAtPoint([img]);

    assert.equal(PVI.find(img, 10, 10), "https://app.local/output/first.png");
    assert.equal(img.href, undefined, "<img> element must not receive a synthetic href expando");

    // Mutate src in-place (SwarmUI / ComfyUI preview pattern)
    img.src = "https://app.local/output/second.png";
    img.currentSrc = "https://app.local/output/second.png";
    PVI.resetNode(img);

    const resolved = PVI.find(img, 10, 10);
    assert.equal(resolved, "https://app.local/output/second.png");
    assert.equal(Array.isArray(resolved), false, "must not return [staleSrc, currentSrc]");
});

test("m_over invalidates cached IMGS_c_resolved when <img> src changes in-place (#216)", () => {
    const { body, PVI, setElementsAtPoint } = createHarness();
    const img = new FakeHTMLElement("img", {
        src: "https://app.local/output/first.png",
        currentSrc: "https://app.local/output/first.png",
        parentNode: body,
    });
    setElementsAtPoint([img]);

    PVI.m_over({ target: img, clientX: 10, clientY: 10 });
    assert.equal(img.IMGS_c_resolved, "https://app.local/output/first.png");
    assert.equal(PVI.SRC, "https://app.local/output/first.png");

    // Mutate src in-place without relying on MutationObserver
    img.src = "https://app.local/output/second.png";
    img.currentSrc = "https://app.local/output/second.png";
    PVI.TRG = null;

    PVI.m_over({ target: img, clientX: 10, clientY: 10 });
    assert.equal(img.IMGS_c_resolved, "https://app.local/output/second.png");
    assert.equal(PVI.SRC, "https://app.local/output/second.png");
});

test("anchor wrapper href still resolves normally for linked thumbnails", () => {
    const { body, PVI, setElementsAtPoint } = createHarness();
    const anchor = new FakeHTMLElement("a", {
        href: "https://app.local/full/photo.png",
        parentNode: body,
    });
    const img = new FakeHTMLElement("img", {
        src: "https://app.local/thumb/photo.png",
        currentSrc: "https://app.local/thumb/photo.png",
        parentNode: anchor,
    });
    setElementsAtPoint([img, anchor]);

    const resolved = PVI.find(img, 10, 10);
    assert.equal(Array.isArray(resolved) ? resolved[0] : resolved, "https://app.local/full/photo.png");
});
