import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../src/content/content.js", import.meta.url), "utf8");
const start = source.indexOf("        album: function (idx, manual) {");
const end = source.indexOf("\n        parseExtensionItem(item) {", start);
const albumMethod = source.slice(start, end).replace(/^        album: function/, "function album").replace(/},\s*$/, "}");

function runAlbum({ caption }) {
    const album = [1, ["image-1", "first"], ["image-2", "second"]];
    const target = { IMGS_album: "gallery" };
    const calls = [];
    const context = vm.createContext({
        PVI: {
            TRG: target,
            stack: { gallery: album },
            fullZm: false,
            timers: {},
            state: 4,
            gallery: state => calls.push(["gallery", state]),
            resetNode: () => calls.push(["resetNode"]),
            CAP: caption,
            CAP_TIME: caption ? { style: {} } : null,
            parseExtensionItem: item => item,
            prepareCaption: (node, text) => calls.push(["prepareCaption", node, text]),
            set: src => calls.push(["set", src]),
            _preload: src => calls.push(["preload", src]),
        },
        cfg: { hz: { pileCycle: false, preload: 0 } },
        clearInterval: () => {},
    });

    vm.runInContext(`${albumMethod}; this.navigateAlbum = album;`, context);
    context.navigateAlbum(1, true);
    return { album, calls };
}

test("navigating a gallery works without caption options and keeps captions when enabled", () => {
    const withoutCaption = runAlbum({ caption: null });
    assert.equal(withoutCaption.album[0], 2);
    assert.ok(withoutCaption.calls.some(call => call[0] === "set" && call[1] === "image-2"));

    const caption = { style: {}, firstChild: { textContent: "" } };
    const withCaption = runAlbum({ caption });
    assert.equal(caption.firstChild.textContent, "2 / 2");
    assert.ok(withCaption.calls.some(call => call[0] === "set" && call[1] === "image-2"));
});
