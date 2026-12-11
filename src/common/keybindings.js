"use strict";

// Shortcut actions, their default key bindings, the contexts they work in, and the rules for
// resolving and reporting overlapping bindings.  This file has no DOM dependencies, so the
// content script, the options page, and the service worker can all load it.
//
// Terms used here:
// - A "chord" is a normalized key combination: modifiers in the order ctrl, shift, alt, meta,
//   then the key name used by `shortcut.key()` in app.js (e.g., "ctrl+shift+O", "PgDn", "M1").
//   A lone modifier name ("shift") is a tap of that modifier.
// - A "binding" is a chord plus an optional `when` expression that narrows where it applies.
// - A "context" is a set of boolean flags describing the pop-up's current state.
// - "Overrides" are the user's stored bindings for the actions they changed; every other action
//   uses its defaults.
var Keybindings = (() => {
    // Context flags.  `when` expressions may only use these names.
    const CONTEXTS = {
        pending: "A pop-up is about to appear",
        popup: "A pop-up is loading or shown",
        visible: "A pop-up is shown",
        fullZm: "Full-zoom is on",
        album: "The pop-up shows an album item",
        video: "The pop-up plays video or audio",
        image: "The pop-up shows an image",
        singleArrowSeek: "\"Use single Right/Left keys in albums\" is on",
    };

    // Flags that describe settings rather than pop-up state.  Overlap analysis uses their
    // current values instead of trying both.
    const SETTING_CONTEXTS = new Set(["singleArrowSeek"]);

    const GROUPS = [
        { id: "popup", label: "Pop-up" },
        { id: "view", label: "View and Full-Zoom" },
        { id: "album", label: "Album" },
        { id: "media", label: "Video and Audio" },
        { id: "caption", label: "Caption" },
        { id: "save", label: "Save and Copy" },
        { id: "open", label: "Open and Send" },
        { id: "general", label: "General" },
    ];

    // Right/Left seek a video, but in an album they step through the items instead, unless the
    // single-arrow option is on.
    const seekInAlbumOnlyIfSet = key => ({
        key,
        when: "!album || singleArrowSeek",
        // (a word joiner after the slash keeps "Right/Left" on one line)
        note: "in albums, only when “Use single Right/\u2060Left keys to seek videos in albums” is on",
    });

    // The order of this list is the priority order: when one chord is bound to several actions
    // that are active at the same time, the first one listed runs.
    //
    // Fields:
    // - `when`: where the action works (all of its bindings).
    // - `defaults`: chords, or { key, when, note } objects.  The `when` narrows that binding
    //   further, and the `note` explains it in the shortcut editor.  Only defaults can narrow a
    //   binding this way; the editor adds plain bindings.
    // - `shiftFallback: false`: Shift + an unbound chord never falls back to this action
    //   (see `resolve()`).
    // - `inTextInput: true`: runs even while typing, when shortcuts are otherwise off there.
    const ACTIONS = [
        { id: "popup.cancel", group: "popup", label: "Cancel a pop-up that hasn't appeared yet", when: "pending", defaults: ["Esc"], inTextInput: true },
        { id: "media.playPause", group: "media", label: "Play or pause (hold for double speed)", when: "visible && video", defaults: ["Space", "ctrl+Space"], shiftFallback: false },
        { id: "general.preload", group: "general", label: "Preload this page's images", when: "", defaults: ["shift+alt+L"] },
        { id: "general.toggleSite", group: "general", label: "Turn Imagus on or off for this site", when: "", defaults: ["shift+alt+D"] },
        { id: "view.fullscreen", group: "view", label: "Toggle fullscreen", when: "visible", defaults: ["F"], shiftFallback: false },
        { id: "save.save", group: "save", label: "Save", when: "popup", defaults: ["ctrl+S"], shiftFallback: false },
        { id: "save.copyImage", group: "save", label: "Copy the image or video frame", when: "visible", defaults: ["I"], shiftFallback: false },
        { id: "save.copyUrl", group: "save", label: "Copy the URL (press twice for the caption)", when: "visible", defaults: ["ctrl+C"], shiftFallback: false },
        { id: "view.zoomIn", group: "view", label: "Zoom in", when: "popup", defaults: ["+", "="] },
        { id: "view.zoomOut", group: "view", label: "Zoom out", when: "popup", defaults: ["-"] },
        { id: "album.grid", group: "album", label: "Show or hide the album grid", when: "popup", defaults: ["A"] },
        { id: "view.hiRes", group: "view", label: "Switch between high and low resolution", when: "popup", defaults: ["Tab"] },
        { id: "view.hiResDefault", group: "view", label: "Switch resolution, and flip the default until the page reloads", when: "popup", defaults: ["shift+Tab"] },
        { id: "popup.hide", group: "popup", label: "Hide the pop-up and stop loading", when: "popup", defaults: ["Esc"], shiftFallback: false },
        { id: "view.fullZoom", group: "view", label: "Enter or leave full-zoom", when: "popup", defaults: ["Z", "Enter"] },
        { id: "view.fullZoomOtherMode", group: "view", label: "Enter full-zoom in the other move mode, or switch modes", when: "popup", defaults: ["shift+Z", "shift+Enter"] },
        { id: "media.controls", group: "media", label: "Show or hide the player controls", when: "popup && video", defaults: ["shift+Space"] },
        { id: "media.forward", group: "media", label: "Forward 5 seconds", when: "popup && video", defaults: [seekInAlbumOnlyIfSet("Right"), "ctrl+Right"] },
        { id: "media.back", group: "media", label: "Back 5 seconds", when: "popup && video", defaults: [seekInAlbumOnlyIfSet("Left"), "ctrl+Left"] },
        { id: "media.forwardLong", group: "media", label: "Forward 15 seconds", when: "popup && video", defaults: [seekInAlbumOnlyIfSet("shift+Right"), "ctrl+shift+Right"] },
        { id: "media.backLong", group: "media", label: "Back 15 seconds", when: "popup && video", defaults: [seekInAlbumOnlyIfSet("shift+Left"), "ctrl+shift+Left"] },
        { id: "media.volumeUp", group: "media", label: "Volume up", when: "popup && video", defaults: ["Up", "ctrl+Up"] },
        { id: "media.volumeDown", group: "media", label: "Volume down", when: "popup && video", defaults: ["Down", "ctrl+Down"] },
        { id: "media.faster", group: "media", label: "Faster", when: "popup && video", defaults: ["shift+Up"] },
        { id: "media.slower", group: "media", label: "Slower", when: "popup && video", defaults: ["shift+Down"] },
        { id: "album.next", group: "album", label: "Next item", when: "popup && album", defaults: ["Space", "Right", "PgDn"] },
        { id: "album.previous", group: "album", label: "Previous item", when: "popup && album", defaults: ["shift+Space", "Left", "PgUp"] },
        { id: "album.forward5", group: "album", label: "Forward 5 items", when: "popup && album", defaults: ["shift+Right", "shift+PgDn"] },
        { id: "album.back5", group: "album", label: "Back 5 items", when: "popup && album", defaults: ["shift+Left", "shift+PgUp"] },
        { id: "album.first", group: "album", label: "First item", when: "popup && album", defaults: ["Home"] },
        { id: "album.last", group: "album", label: "Last item", when: "popup && album", defaults: ["End"] },
        { id: "album.jump", group: "album", label: "Go to an item number, or search the captions", when: "popup && album", defaults: ["shift+End"] },
        { id: "media.nextFrame", group: "media", label: "Next frame (audio: forward 4 seconds)", when: "popup && video", defaults: ["."] },
        { id: "media.previousFrame", group: "media", label: "Previous frame (audio: back 4 seconds)", when: "popup && video", defaults: [","] },
        ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(tenths => ({
            id: "media.jumpTo" + tenths * 10,
            group: "media",
            label: tenths ? `Jump to ${tenths * 10}%` : "Jump to the start",
            when: "popup && video",
            defaults: ["shift+" + tenths],
        })),
        { id: "view.sizeNatural", group: "view", label: "Natural size", when: "popup", defaults: ["1"] },
        { id: "view.sizeFit", group: "view", label: "Auto fit", when: "popup", defaults: ["2"] },
        { id: "view.sizeFitWidth", group: "view", label: "Fit to width", when: "popup", defaults: ["4"] },
        { id: "view.sizeFitHeight", group: "view", label: "Fit to height", when: "popup", defaults: ["5"] },
        { id: "view.sizeFitBoth", group: "view", label: "Fit both", when: "popup", defaults: ["3"] },
        { id: "view.sizeZoomLock", group: "view", label: "Zoom lock", when: "popup", defaults: ["0"] },
        { id: "view.scaleUp", group: "view", label: "Turn scaling up small images on or off", when: "popup && !fullZm", defaults: ["`"] },
        { id: "view.fullSpace", group: "view", label: "Turn using all available space on or off", when: "popup", defaults: [] },
        { id: "view.flipVertical", group: "view", label: "Flip vertically", when: "popup", defaults: ["Q"] },
        { id: "view.flipHorizontal", group: "view", label: "Flip horizontally", when: "popup", defaults: ["W"] },
        { id: "view.rotateLeft", group: "view", label: "Rotate left", when: "popup", defaults: ["E"] },
        { id: "view.rotateRight", group: "view", label: "Rotate right", when: "popup", defaults: ["R"] },
        { id: "caption.wrap", group: "caption", label: "Wrap or unwrap the caption", when: "popup", defaults: ["C"] },
        { id: "caption.cycle", group: "caption", label: "Cycle what the caption shows", when: "popup", defaults: ["shift+C"] },
        { id: "general.history", group: "general", label: "Add to or remove from history", when: "popup", defaults: ["H"] },
        { id: "general.autoHistory", group: "general", label: "Turn automatic history on or off until the page reloads", when: "popup", defaults: ["shift+H"] },
        { id: "open.sendTo", group: "open", label: "Send the image to the marked sites", when: "popup && image", defaults: ["S"] },
        { id: "open.sendToBackground", group: "open", label: "Send the image to the marked sites, in background tabs", when: "popup && image", defaults: ["shift+S"] },
        { id: "open.tab", group: "open", label: "Open in a new tab", when: "popup", defaults: ["O"] },
        { id: "open.backgroundTab", group: "open", label: "Open in a background tab", when: "popup", defaults: ["shift+O", "ctrl+shift+O"] },
        { id: "open.window", group: "open", label: "Open in a popup window", when: "visible", defaults: ["ctrl+O"] },
        { id: "general.preferences", group: "general", label: "Open the preferences", when: "popup", defaults: ["P"] },
        { id: "media.mute", group: "media", label: "Mute or unmute", when: "popup && video", defaults: ["M"] },
    ];

    const actionById = new Map(ACTIONS.map((action, priority) => [action.id, { ...action, priority }]));

    // MARK: ---- Chords ----

    const MODIFIERS = ["ctrl", "shift", "alt", "meta"];
    const MODIFIER_ALIASES = { ctrl: "ctrl", control: "ctrl", shift: "shift", alt: "alt", option: "alt", meta: "meta", cmd: "meta", command: "meta", win: "meta" };
    const KEY_NAMES = [
        "BS", "Tab", "Esc", "Space", "Ins", "Del", "Enter", "PgUp", "PgDn", "End", "Home",
        "Left", "Up", "Right", "Down", "M1", "M3", "M4",
        "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12",
    ];
    const KEY_ALIASES = {
        ...Object.fromEntries(KEY_NAMES.map(name => [name.toLowerCase(), name])),
        backspace: "BS", escape: "Esc", insert: "Ins", delete: "Del", return: "Enter",
        pageup: "PgUp", pagedown: "PgDn", arrowleft: "Left", arrowup: "Up", arrowright: "Right", arrowdown: "Down",
    };

    // Returns the canonical form of a chord, or null if it isn't valid.
    function normalizeChord(chord) {
        if (typeof chord !== "string") return null;
        let text = chord.trim();
        if (!text) return null;

        // "+" is both the separator and a key name
        let keyName = null;
        if (text === "+" || text.endsWith("++")) {
            keyName = "+";
            text = text.slice(0, -1);
        } else if (text.endsWith("+")) {
            return null;
        }
        const parts = text.split("+").map(part => part.trim()).filter(Boolean);
        if (keyName === null) {
            const lastPart = parts.pop();
            if (!lastPart) return null;
            const lastPartModifier = MODIFIER_ALIASES[lastPart.toLowerCase()];
            // a lone modifier is a tap of that modifier
            if (lastPartModifier && !parts.length) return lastPartModifier;
            keyName = lastPart.length === 1 ? lastPart.toUpperCase() : KEY_ALIASES[lastPart.toLowerCase()] ?? null;
            if (!keyName) return null;
        }
        const modifiers = new Set();
        for (const part of parts) {
            const modifier = MODIFIER_ALIASES[part.toLowerCase()];
            if (!modifier) return null;
            modifiers.add(modifier);
        }
        return MODIFIERS.filter(modifier => modifiers.has(modifier)).map(modifier => modifier + "+").join("") + keyName;
    }

    function isTapChord(chord) {
        return MODIFIERS.includes(chord);
    }

    function splitChord(chord) {
        if (isTapChord(chord)) return { modifiers: [], key: chord, tap: true };
        const keyName = chord.endsWith("++") || chord === "+" ? "+" : chord.slice(chord.lastIndexOf("+") + 1);
        const modifierText = chord.slice(0, chord.length - keyName.length);
        return { modifiers: modifierText.split("+").filter(Boolean), key: keyName, tap: false };
    }

    function withoutShift(chord) {
        return chord.startsWith("shift+") ? chord.slice(6) : chord.replace("+shift+", "+");
    }

    const KEY_LABELS = { M1: "Middle click", M3: "Back button", M4: "Forward button", BS: "Backspace", Esc: "Esc", PgUp: "Page Up", PgDn: "Page Down", Ins: "Insert", Del: "Delete" };

    // Human-readable chord text, e.g., "Ctrl+Shift+O", "Shift (tap)", "Middle click".
    function formatChord(chord, { mac = false } = {}) {
        const { modifiers, key, tap } = splitChord(chord);
        const modifierLabel = modifier => ({ ctrl: "Ctrl", shift: "Shift", alt: mac ? "Option" : "Alt", meta: mac ? "Cmd" : "Meta" })[modifier];
        if (tap) return modifierLabel(key) + " (tap)";
        return [...modifiers.map(modifierLabel), KEY_LABELS[key] || key].join("+");
    }

    // MARK: ---- "When" expressions ----
    // Grammar: expression := term ("||" term)*;  term := factor ("&&" factor)*;
    //          factor := "!" factor | "(" expression ")" | flag
    // Compiled to closures, because extension pages can't use eval or `new Function`.

    const compiledWhen = new Map();

    function compileWhen(expression) {
        const text = (expression || "").trim();
        if (compiledWhen.has(text)) return compiledWhen.get(text);
        if (!text) {
            const always = () => true;
            compiledWhen.set(text, always);
            return always;
        }

        const tokens = text.match(/&&|\|\||[!()]|[A-Za-z]+|\S/g);
        let position = 0;
        const peek = () => tokens[position];
        const take = expected => {
            const token = tokens[position++];
            if (expected && token !== expected) throw new SyntaxError(`Expected "${expected}" in when expression "${text}"`);
            return token;
        };
        const parseExpression = () => {
            const terms = [parseTerm()];
            while (peek() === "||") {
                take();
                terms.push(parseTerm());
            }
            return terms.length === 1 ? terms[0] : context => terms.some(term => term(context));
        };
        const parseTerm = () => {
            const factors = [parseFactor()];
            while (peek() === "&&") {
                take();
                factors.push(parseFactor());
            }
            return factors.length === 1 ? factors[0] : context => factors.every(factor => factor(context));
        };
        const parseFactor = () => {
            const token = take();
            if (token === "!") {
                const negated = parseFactor();
                return context => !negated(context);
            }
            if (token === "(") {
                const inner = parseExpression();
                take(")");
                return inner;
            }
            if (!Object.hasOwn(CONTEXTS, token)) throw new SyntaxError(`Unknown context "${token}" in when expression "${text}"`);
            return context => !!context[token];
        };

        const evaluate = parseExpression();
        if (position !== tokens.length) throw new SyntaxError(`Unexpected "${peek()}" in when expression "${text}"`);
        compiledWhen.set(text, evaluate);
        return evaluate;
    }

    const CONTEXT_LABELS = {
        pending: "Pending pop-up",
        popup: "Pop-up",
        visible: "Shown pop-up",
        fullZm: "Full-zoom",
        album: "Album",
        video: "Video/audio",
        image: "Image",
        singleArrowSeek: "Single-arrow seeking",
    };

    // Short, readable form of a when expression for the options page, e.g.,
    // "!album || singleArrowSeek" → "not Album, or Single-arrow seeking".
    function describeWhen(expression) {
        const tokens = (expression || "").match(/&&|\|\||[!()]|[A-Za-z]+/g) || [];
        return tokens
            .map(token => ({ "&&": " · ", "||": ", or ", "!": "not ", "(": "(", ")": ")" })[token] ?? CONTEXT_LABELS[token] ?? token)
            .join("");
    }

    // Explains a binding's own context, in a sentence fragment: the matching default's note, or a
    // generic description for a narrowed binding that came from elsewhere (an import, say).
    function bindingNote(actionId, binding) {
        if (!binding.when) return "";
        const matchingDefault = actionById.get(actionId)?.defaults.find(entry =>
            typeof entry === "object" && normalizeChord(entry.key) === binding.key && entry.when === binding.when);
        return matchingDefault?.note || `only when: ${describeWhen(binding.when)}`;
    }

    function combineWhen(actionWhen, bindingWhen) {
        if (!actionWhen) return bindingWhen || "";
        if (!bindingWhen) return actionWhen;
        return `(${actionWhen}) && (${bindingWhen})`;
    }

    // MARK: ---- Bindings ----

    // Returns a normalized binding ({ key, when }), or null if the entry isn't valid.
    function normalizeBinding(entry) {
        const isObject = entry && typeof entry === "object";
        const key = normalizeChord(isObject ? entry.key : entry);
        if (!key) return null;
        const when = isObject && typeof entry.when === "string" ? entry.when.trim() : "";
        if (when) {
            try {
                compileWhen(when);
            } catch {
                return null;
            }
        }
        return { key, when };
    }

    // The storable form of a binding: a plain chord string unless it has its own `when`.
    function compactBinding(binding) {
        return binding.when ? { key: binding.key, when: binding.when } : binding.key;
    }

    function bindingsEqual(firstList, secondList) {
        if (firstList.length !== secondList.length) return false;
        return firstList.every((binding, index) => binding.key === secondList[index].key && binding.when === secondList[index].when);
    }

    function defaultBindings(actionId) {
        return actionById.get(actionId).defaults.map(normalizeBinding);
    }

    // Cleans stored overrides: drops invalid entries and duplicates, and keeps unknown action IDs
    // (written by a newer version) so a downgrade-and-upgrade round trip doesn't lose them.
    function sanitizeOverrides(overrides) {
        const sanitized = {};
        if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) return sanitized;
        for (const [actionId, entries] of Object.entries(overrides)) {
            if (!Array.isArray(entries)) continue;
            const seen = new Set();
            sanitized[actionId] = entries
                .map(normalizeBinding)
                .filter(binding => {
                    if (!binding) return false;
                    const identity = binding.key + "\u0000" + binding.when;
                    if (seen.has(identity)) return false;
                    seen.add(identity);
                    return true;
                })
                .map(compactBinding);
        }
        return sanitized;
    }

    // Returns overrides for only the actions whose bindings differ from their defaults.
    function overridesFromBindings(bindingsByAction) {
        const overrides = {};
        for (const [actionId, entries] of Object.entries(bindingsByAction)) {
            if (!actionById.has(actionId)) {
                overrides[actionId] = entries;
                continue;
            }
            const normalized = entries.map(normalizeBinding).filter(Boolean);
            if (!bindingsEqual(normalized, defaultBindings(actionId))) {
                overrides[actionId] = normalized.map(compactBinding);
            }
        }
        return overrides;
    }

    // Builds the lookup structure used to resolve key presses and analyze overlaps.
    function createKeymap(overrides) {
        const sanitized = sanitizeOverrides(overrides);
        const bindingsByAction = new Map();
        const entriesByChord = new Map();

        for (const action of actionById.values()) {
            const isOverridden = Object.hasOwn(sanitized, action.id);
            const bindings = isOverridden ? sanitized[action.id].map(normalizeBinding) : defaultBindings(action.id);
            bindingsByAction.set(action.id, bindings);
            for (const binding of bindings) {
                const whenText = combineWhen(action.when, binding.when);
                const entry = { action, binding, whenText, isActive: compileWhen(whenText) };
                if (!entriesByChord.has(binding.key)) entriesByChord.set(binding.key, []);
                entriesByChord.get(binding.key).push(entry);
            }
        }
        for (const entries of entriesByChord.values()) {
            entries.sort((first, second) => first.action.priority - second.action.priority);
        }

        return {
            overrides: sanitized,
            bindingsFor: actionId => bindingsByAction.get(actionId) || [],
            isModified: actionId => Object.hasOwn(sanitized, actionId),
            entriesFor: chord => entriesByChord.get(chord) || [],
            chords: () => [...entriesByChord.keys()],
            usesKey: keyName => [...entriesByChord.keys()].some(chord => splitChord(chord).key === keyName),
            resolve: (chord, context, options) => resolve(entriesByChord, chord, context, options),
        };
    }

    // Finds the action to run for a chord in a context.  The first active binding in priority
    // order wins.  If nothing is bound to a chord that includes Shift, the chord without Shift
    // is tried, because most actions have always ignored Shift unless it changes what they do.
    function resolve(entriesByChord, chord, context, { inTextInput = false } = {}) {
        const findActive = (candidateChord, isFallback) => {
            for (const entry of entriesByChord.get(candidateChord) || []) {
                if (inTextInput && !entry.action.inTextInput) continue;
                if (isFallback && entry.action.shiftFallback === false) continue;
                if (entry.isActive(context)) return entry;
            }
            return null;
        };
        const exactMatch = findActive(chord, false);
        if (exactMatch || isTapChord(chord) || !splitChord(chord).modifiers.includes("shift")) return exactMatch;
        return findActive(withoutShift(chord), true);
    }

    // MARK: ---- Overlap analysis ----

    function possibleContexts(settings) {
        const stateFlags = Object.keys(CONTEXTS).filter(flag => !SETTING_CONTEXTS.has(flag));
        const contexts = [];
        for (let combination = 0; combination < 1 << stateFlags.length; combination++) {
            const context = { ...settings };
            stateFlags.forEach((flag, bit) => context[flag] = !!(combination & (1 << bit)));
            if (context.visible && !context.popup) continue;
            if (context.pending && context.popup) continue;
            if (context.fullZm && !context.visible) continue;
            if ((context.album || context.video || context.image) && !context.popup) continue;
            if (context.image && context.video) continue;
            contexts.push(context);
        }
        return contexts;
    }

    // Reports every binding that shares its chord with a higher-priority binding in some context.
    // A "conflict" never runs, because a higher-priority binding is active wherever it is.
    // An "overlap" runs in some contexts but not others.
    function analyzeOverlaps(keymap, settings = {}) {
        const contexts = possibleContexts(settings);
        const findings = [];
        for (const chord of keymap.chords()) {
            const entries = keymap.entriesFor(chord);
            if (entries.length < 2) continue;
            entries.forEach((entry, index) => {
                const higherEntries = entries.slice(0, index);
                const activeContexts = contexts.filter(context => entry.isActive(context));
                if (!activeContexts.length || !higherEntries.length) return;
                const winners = new Set();
                let shadowedCount = 0;
                for (const context of activeContexts) {
                    const winner = higherEntries.find(higher => higher.isActive(context));
                    if (!winner) continue;
                    shadowedCount++;
                    winners.add(winner.action.id);
                }
                if (!shadowedCount) return;
                findings.push({
                    chord,
                    actionId: entry.action.id,
                    binding: entry.binding,
                    severity: shadowedCount === activeContexts.length ? "conflict" : "overlap",
                    shadowedBy: [...winners].sort((first, second) => actionById.get(first).priority - actionById.get(second).priority),
                });
            });
        }
        return findings;
    }

    // Validates the registry once, so a typo fails loudly during development.
    for (const action of ACTIONS) {
        compileWhen(action.when);
        for (const entry of action.defaults) {
            if (!normalizeBinding(entry)) throw new Error(`Invalid default binding for ${action.id}: ${JSON.stringify(entry)}`);
        }
    }

    return {
        CONTEXTS,
        GROUPS,
        ACTIONS: [...actionById.values()],
        getAction: actionId => actionById.get(actionId),
        normalizeChord,
        normalizeBinding,
        compactBinding,
        isTapChord,
        splitChord,
        formatChord,
        compileWhen,
        combineWhen,
        describeWhen,
        bindingNote,
        defaultBindings,
        sanitizeOverrides,
        overridesFromBindings,
        createKeymap,
        analyzeOverlaps,
    };
})();
