"use strict";

// LEGACY-KEYS: This whole file supports the old single-key `keys` settings, which the
// `keybindings` settings replaced.  It converts a stored or imported `keys` object into
// keybinding overrides, and builds the read-only `cfg.keys` view that sieve rules may read.
//
// To remove the legacy support later, delete this file and all code tagged LEGACY-KEYS (search
// the repository for the tag; it marks a line, or the block it introduces).  Also remove this
// file from the "background" scripts in manifest_firefox.json, which can't carry the tag
// because JSON has no comments.  Stored `keys` values are left in place on purpose, so a
// downgrade keeps working; removing the support doesn't need to delete them.
var LegacyKeys = (() => {
    // The `keys` defaults from defaults.json at the time of the change.  The old prefs loader
    // filled any missing key from these, so the migration does the same.
    const DEFAULT_KEYS = {
        mOrig: "1",
        mFit: "2",
        mFitBoth: "3",
        mFitW: "4",
        mFitH: "5",
        mZoomLock: "0",
        toggleScaleUp: "`",
        rotL: "E",
        rotR: "R",
        flipH: "Q",
        flipV: "W",
        prefs: "P",
        send: "S",
        hiResToggle: "Tab",
        gallery: "A",
        copyImg: "I",
        hz_toggle: "D",
        hz_preload: "L",
        hz_fullZm: "Z",
        hz_fullZm2: "Enter",
        hz_fullSpace: "",
        fullscreen: "F",
        fullscreen2: "",
        hz_caption: "C",
        openTab: "O",
        framePrev: ",",
        frameNext: ".",
        pause: "Space",
        hz_history: "H",
    };

    const MOUSE_KEYS = new Set(["M1", "M3", "M4"]);

    // Returns the full binding list of every action, reproducing what the old key handler did
    // with the given `keys` values: which modifiers each key accepted, and the variants that
    // Shift or Ctrl selected.
    function toBindings(keys) {
        const merged = { ...DEFAULT_KEYS };
        for (const [name, value] of Object.entries(keys || {})) {
            // the old loader replaced values of the wrong type with the default
            if (typeof value === "string" || !Object.hasOwn(DEFAULT_KEYS, name)) merged[name] = value;
        }
        const key = name => (typeof merged[name] === "string" && merged[name].trim()) || null;
        const prefixed = (prefix, name) => key(name) && prefix + key(name);
        const visibleOnly = chord => chord && { key: chord, when: "visible" };

        // The old open-tab handler picked the tab type from the event: Shift chose a background
        // tab and Ctrl a popup window for keys, but the middle button always opened a
        // background tab, and the other buttons ignored Shift.
        const openTabKey = key("openTab");
        const openTabButton = openTabKey && MOUSE_KEYS.has(openTabKey.toUpperCase()) ? openTabKey.toUpperCase() : null;
        let openBindings;
        if (openTabButton === "M1") {
            openBindings = { tab: [], backgroundTab: ["M1", visibleOnly("ctrl+M1")], window: [] };
        } else if (openTabButton) {
            openBindings = { tab: [openTabButton], backgroundTab: [], window: ["ctrl+" + openTabButton] };
        } else {
            openBindings = {
                tab: [openTabKey],
                backgroundTab: [prefixed("shift+", "openTab"), visibleOnly(prefixed("ctrl+shift+", "openTab"))],
                window: [prefixed("ctrl+", "openTab")],
            };
        }

        const keyBased = {
            "popup.cancel": ["Esc"],
            "media.playPause": [key("pause"), "ctrl+Space"],
            "general.preload": [prefixed("shift+alt+", "hz_preload")],
            "general.toggleSite": [prefixed("shift+alt+", "hz_toggle")],
            "save.save": ["ctrl+S", key("hz_save")],
            "save.copyImage": [key("copyImg")],
            "save.copyUrl": ["ctrl+C", key("hz_copy")],
            "album.grid": [key("gallery")],
            "view.hiRes": [key("hiResToggle")],
            "view.hiResDefault": [prefixed("shift+", "hiResToggle")],
            "popup.hide": ["Esc", key("hz_reset")],
            "view.fullscreen": [key("fullscreen"), key("fullscreen2")],
            "view.fullZoom": [key("hz_fullZm"), key("hz_fullZm2")],
            "view.fullZoomOtherMode": [prefixed("shift+", "hz_fullZm"), prefixed("shift+", "hz_fullZm2")],
            "media.nextFrame": [key("frameNext")],
            "media.previousFrame": [key("framePrev")],
            "view.sizeNatural": [key("mOrig")],
            "view.sizeFit": [key("mFit")],
            "view.sizeFitWidth": [key("mFitW")],
            "view.sizeFitHeight": [key("mFitH")],
            "view.sizeFitBoth": [key("mFitBoth")],
            "view.sizeZoomLock": [key("mZoomLock")],
            "view.scaleUp": [key("toggleScaleUp")],
            "view.fullSpace": [key("hz_fullSpace")],
            // the old `flipH` key flipped vertically, and `flipV` horizontally
            "view.flipVertical": [key("flipH")],
            "view.flipHorizontal": [key("flipV")],
            "view.rotateLeft": [key("rotL")],
            "view.rotateRight": [key("rotR")],
            "caption.wrap": [key("hz_caption")],
            "caption.cycle": [prefixed("shift+", "hz_caption")],
            "general.history": [key("hz_history")],
            "general.autoHistory": [prefixed("shift+", "hz_history")],
            "open.sendTo": [key("send")],
            "open.sendToBackground": [prefixed("shift+", "send")],
            "open.tab": openBindings.tab,
            "open.backgroundTab": openBindings.backgroundTab,
            "open.window": openBindings.window,
            "general.preferences": [key("prefs")],
        };

        const bindingsByAction = {};
        for (const action of Keybindings.ACTIONS) {
            const entries = Object.hasOwn(keyBased, action.id) ? keyBased[action.id] : action.defaults;
            bindingsByAction[action.id] = entries.filter(Boolean);
        }
        return bindingsByAction;
    }

    // Converts a `keys` object to the overrides that reproduce it.  Default `keys` values
    // produce no overrides.
    function toOverrides(keys) {
        return Keybindings.sanitizeOverrides(Keybindings.overridesFromBindings(toBindings(keys)));
    }

    // Legacy `keys` name → where the view finds its value: among the action's bindings that are
    // the `prefix` plus a key with no other modifiers, not counting the built-in `skip` chord,
    // the one at `position` (the second, for the names that held an action's second key).
    const VIEW_SOURCES = {
        mOrig: { actionId: "view.sizeNatural" },
        mFit: { actionId: "view.sizeFit" },
        mFitBoth: { actionId: "view.sizeFitBoth" },
        mFitW: { actionId: "view.sizeFitWidth" },
        mFitH: { actionId: "view.sizeFitHeight" },
        mZoomLock: { actionId: "view.sizeZoomLock" },
        toggleScaleUp: { actionId: "view.scaleUp" },
        rotL: { actionId: "view.rotateLeft" },
        rotR: { actionId: "view.rotateRight" },
        flipH: { actionId: "view.flipVertical" },
        flipV: { actionId: "view.flipHorizontal" },
        prefs: { actionId: "general.preferences" },
        send: { actionId: "open.sendTo" },
        hiResToggle: { actionId: "view.hiRes" },
        gallery: { actionId: "album.grid" },
        copyImg: { actionId: "save.copyImage" },
        hz_toggle: { actionId: "general.toggleSite", prefix: "shift+alt+" },
        hz_preload: { actionId: "general.preload", prefix: "shift+alt+" },
        hz_fullZm: { actionId: "view.fullZoom" },
        hz_fullZm2: { actionId: "view.fullZoom", position: 1 },
        hz_fullSpace: { actionId: "view.fullSpace" },
        fullscreen: { actionId: "view.fullscreen" },
        fullscreen2: { actionId: "view.fullscreen", position: 1 },
        hz_caption: { actionId: "caption.wrap" },
        openTab: { actionId: "open.tab" },
        framePrev: { actionId: "media.previousFrame" },
        frameNext: { actionId: "media.nextFrame" },
        pause: { actionId: "media.playPause" },
        hz_history: { actionId: "general.history" },
        hz_save: { actionId: "save.save" },
        hz_copy: { actionId: "save.copyUrl" },
        hz_reset: { actionId: "popup.hide", skip: "Esc" },
    };

    // Builds a read-only, `keys`-shaped object from the current bindings, for sieve rules that
    // read `cfg.keys`.  Each value is one of the action's bindings with no other modifiers.
    function view(keymap) {
        const legacyKeys = {};
        for (const [name, { actionId, prefix = "", skip = null, position = 0 }] of Object.entries(VIEW_SOURCES)) {
            const candidates = keymap.bindingsFor(actionId)
                .map(binding => binding.key)
                .filter(chord => chord !== skip && chord.startsWith(prefix) && !Keybindings.splitChord(chord.slice(prefix.length)).modifiers.length);
            legacyKeys[name] = candidates[position]?.slice(prefix.length) ?? "";
        }
        // The options page always saved this as "" so the [EXT] sieve rule's own open-tab
        // handling wouldn't fire; keep it that way.
        legacyKeys.hz_open = "";
        return Object.freeze(legacyKeys);
    }

    return { DEFAULT_KEYS, toBindings, toOverrides, view };
})();
