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
    // Context flags, with the message names the options page shows for them.  `when` expressions
    // may only use these names.
    const CONTEXTS = {
        // a pop-up is about to appear
        pending: "SC_CONTEXT_PENDING",
        // a pop-up is loading or shown
        popup: "SC_CONTEXT_POPUP",
        // a pop-up is shown
        visible: "SC_CONTEXT_VISIBLE",
        // full-zoom is on
        fullZm: "SC_CONTEXT_FULL_ZOOM",
        // the pop-up shows an album item
        album: "SC_CONTEXT_ALBUM",
        // the pop-up plays video or audio
        video: "SC_CONTEXT_VIDEO",
        // the pop-up shows an image
        image: "SC_CONTEXT_IMAGE",
        // the option to seek videos in albums with single Right/Left presses is on
        singleArrowSeek: "SC_CONTEXT_SINGLE_ARROW_SEEK",
    };

    // Flags that describe settings rather than pop-up state.  Overlap analysis uses their
    // current values instead of trying both.
    const SETTING_CONTEXTS = new Set(["singleArrowSeek"]);

    const GROUPS = [
        { id: "popup", labelMessage: "SC_GROUP_POPUP" },
        { id: "view", labelMessage: "SC_GROUP_VIEW" },
        { id: "album", labelMessage: "SC_GROUP_ALBUM" },
        { id: "media", labelMessage: "SC_GROUP_MEDIA" },
        { id: "caption", labelMessage: "SC_GROUP_CAPTION" },
        { id: "save", labelMessage: "SC_GROUP_SAVE" },
        { id: "open", labelMessage: "SC_GROUP_OPEN" },
        { id: "general", labelMessage: "SC_GROUP_GENERAL" },
    ];

    // Right/Left seek a video, but in an album they step through the items instead, unless the
    // single-arrow option is on.
    const seekInAlbumOnlyIfSet = key => ({
        key,
        when: "!album || singleArrowSeek",
        noteMessage: "SC_NOTE_SEEK_IN_ALBUMS",
    });

    // The order of this list is the priority order: when one chord is bound to several actions
    // that are active at the same time, the first one listed runs.
    //
    // Fields:
    // - `labelMessage`: the action's name in the shortcut editor, as a message name in _locales
    //   (with `labelSubstitutions` for $1, $2, and so on).
    // - `when`: where the action works (all of its bindings).
    // - `defaults`: chords, or { key, when, noteMessage } objects.  The `when` narrows that binding
    //   further, and the `noteMessage` (a message name) explains it in the shortcut editor.
    //   Only defaults can narrow a binding this way; the editor adds plain bindings.
    // - `shiftFallback: false`: Shift + an unbound chord never falls back to this action
    //   (see `resolve()`).
    // - `inTextInput: true`: runs even while typing, when shortcuts are otherwise off there.
    const ACTIONS = [
        { id: "popup.cancel", group: "popup", labelMessage: "SC_ACTION_POPUP_CANCEL", when: "pending", defaults: ["Esc"], inTextInput: true },
        { id: "media.playPause", group: "media", labelMessage: "SC_ACTION_MEDIA_PLAY_PAUSE", when: "visible && video", defaults: ["Space", "ctrl+Space"], shiftFallback: false },
        { id: "general.preload", group: "general", labelMessage: "SC_ACTION_GENERAL_PRELOAD", when: "", defaults: ["shift+alt+L"] },
        { id: "general.toggleSite", group: "general", labelMessage: "SC_ACTION_GENERAL_TOGGLE_SITE", when: "", defaults: ["shift+alt+D"] },
        { id: "view.fullscreen", group: "view", labelMessage: "SC_FULLSCREEN", when: "visible", defaults: ["F"], shiftFallback: false },
        { id: "save.save", group: "save", labelMessage: "SC_ACTION_SAVE_SAVE", when: "popup", defaults: ["ctrl+S"], shiftFallback: false },
        { id: "save.copyImage", group: "save", labelMessage: "SC_ACTION_SAVE_COPY_IMAGE", when: "visible", defaults: ["I"], shiftFallback: false },
        { id: "save.copyUrl", group: "save", labelMessage: "SC_ACTION_SAVE_COPY_URL", when: "visible", defaults: ["ctrl+C"], shiftFallback: false },
        { id: "view.zoomIn", group: "view", labelMessage: "SC_ACTION_VIEW_ZOOM_IN", when: "popup", defaults: ["+", "="] },
        { id: "view.zoomOut", group: "view", labelMessage: "SC_ACTION_VIEW_ZOOM_OUT", when: "popup", defaults: ["-"] },
        { id: "album.grid", group: "album", labelMessage: "SC_ACTION_ALBUM_GRID", when: "popup", defaults: ["A"] },
        { id: "view.hiRes", group: "view", labelMessage: "SC_ACTION_VIEW_HI_RES", when: "popup", defaults: ["Tab"] },
        { id: "view.hiResDefault", group: "view", labelMessage: "SC_ACTION_VIEW_HI_RES_DEFAULT", when: "popup", defaults: ["shift+Tab"] },
        { id: "popup.hide", group: "popup", labelMessage: "SC_ACTION_POPUP_HIDE", when: "popup", defaults: ["Esc"], shiftFallback: false },
        { id: "view.fullZoom", group: "view", labelMessage: "SC_ACTION_VIEW_FULL_ZOOM", when: "popup", defaults: ["Z", "Enter"] },
        { id: "view.fullZoomOtherMode", group: "view", labelMessage: "SC_ACTION_VIEW_FULL_ZOOM_OTHER_MODE", when: "popup", defaults: ["shift+Z", "shift+Enter"] },
        { id: "media.controls", group: "media", labelMessage: "SC_ACTION_MEDIA_CONTROLS", when: "popup && video", defaults: ["shift+Space"] },
        { id: "media.forward", group: "media", labelMessage: "SC_ACTION_MEDIA_FORWARD", when: "popup && video", defaults: [seekInAlbumOnlyIfSet("Right"), "ctrl+Right"] },
        { id: "media.back", group: "media", labelMessage: "SC_ACTION_MEDIA_BACK", when: "popup && video", defaults: [seekInAlbumOnlyIfSet("Left"), "ctrl+Left"] },
        { id: "media.forwardLong", group: "media", labelMessage: "SC_ACTION_MEDIA_FORWARD_LONG", when: "popup && video", defaults: [seekInAlbumOnlyIfSet("shift+Right"), "ctrl+shift+Right"] },
        { id: "media.backLong", group: "media", labelMessage: "SC_ACTION_MEDIA_BACK_LONG", when: "popup && video", defaults: [seekInAlbumOnlyIfSet("shift+Left"), "ctrl+shift+Left"] },
        { id: "media.volumeUp", group: "media", labelMessage: "SC_ACTION_MEDIA_VOLUME_UP", when: "popup && video", defaults: ["Up", "ctrl+Up"] },
        { id: "media.volumeDown", group: "media", labelMessage: "SC_ACTION_MEDIA_VOLUME_DOWN", when: "popup && video", defaults: ["Down", "ctrl+Down"] },
        { id: "media.faster", group: "media", labelMessage: "SC_ACTION_MEDIA_FASTER", when: "popup && video", defaults: ["shift+Up"] },
        { id: "media.slower", group: "media", labelMessage: "SC_ACTION_MEDIA_SLOWER", when: "popup && video", defaults: ["shift+Down"] },
        { id: "album.next", group: "album", labelMessage: "SC_ACTION_ALBUM_NEXT", when: "popup && album", defaults: ["Space", "Right", "PgDn"] },
        { id: "album.previous", group: "album", labelMessage: "SC_ACTION_ALBUM_PREVIOUS", when: "popup && album", defaults: ["shift+Space", "Left", "PgUp"] },
        { id: "album.forward5", group: "album", labelMessage: "SC_ACTION_ALBUM_FORWARD5", when: "popup && album", defaults: ["shift+Right", "shift+PgDn"] },
        { id: "album.back5", group: "album", labelMessage: "SC_ACTION_ALBUM_BACK5", when: "popup && album", defaults: ["shift+Left", "shift+PgUp"] },
        { id: "album.first", group: "album", labelMessage: "SC_ACTION_ALBUM_FIRST", when: "popup && album", defaults: ["Home"] },
        { id: "album.last", group: "album", labelMessage: "SC_ACTION_ALBUM_LAST", when: "popup && album", defaults: ["End"] },
        { id: "album.jump", group: "album", labelMessage: "SC_ACTION_ALBUM_JUMP", when: "popup && album", defaults: ["shift+End"] },
        { id: "media.nextFrame", group: "media", labelMessage: "SC_ACTION_MEDIA_NEXT_FRAME", when: "popup && video", defaults: ["."] },
        { id: "media.previousFrame", group: "media", labelMessage: "SC_ACTION_MEDIA_PREVIOUS_FRAME", when: "popup && video", defaults: [","] },
        ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(tenths => ({
            id: "media.jumpTo" + tenths * 10,
            group: "media",
            labelMessage: tenths ? "SC_ACTION_MEDIA_JUMP_TO_PERCENT" : "SC_ACTION_MEDIA_JUMP_TO_START",
            labelSubstitutions: tenths ? [String(tenths * 10)] : [],
            when: "popup && video",
            defaults: ["shift+" + tenths],
        })),
        { id: "view.sizeNatural", group: "view", labelMessage: "SC_MORIG", when: "popup", defaults: ["1"] },
        { id: "view.sizeFit", group: "view", labelMessage: "SC_MFIT", when: "popup", defaults: ["2"] },
        { id: "view.sizeFitWidth", group: "view", labelMessage: "SC_MFITW", when: "popup", defaults: ["4"] },
        { id: "view.sizeFitHeight", group: "view", labelMessage: "SC_MFITH", when: "popup", defaults: ["5"] },
        { id: "view.sizeFitBoth", group: "view", labelMessage: "SC_MFITBOTH", when: "popup", defaults: ["3"] },
        { id: "view.sizeZoomLock", group: "view", labelMessage: "SC_MZOOMLOCK", when: "popup", defaults: ["0"] },
        { id: "view.scaleUp", group: "view", labelMessage: "SC_ACTION_VIEW_SCALE_UP", when: "popup && !fullZm", defaults: ["`"] },
        { id: "view.fullSpace", group: "view", labelMessage: "SC_ACTION_VIEW_FULL_SPACE", when: "popup", defaults: [] },
        { id: "view.flipVertical", group: "view", labelMessage: "SC_FLIPV", when: "popup", defaults: ["Q"] },
        { id: "view.flipHorizontal", group: "view", labelMessage: "SC_FLIPH", when: "popup", defaults: ["W"] },
        { id: "view.rotateLeft", group: "view", labelMessage: "SC_ROTL", when: "popup", defaults: ["E"] },
        { id: "view.rotateRight", group: "view", labelMessage: "SC_ROTR", when: "popup", defaults: ["R"] },
        { id: "caption.wrap", group: "caption", labelMessage: "SC_ACTION_CAPTION_WRAP", when: "popup", defaults: ["C"] },
        { id: "caption.cycle", group: "caption", labelMessage: "SC_ACTION_CAPTION_CYCLE", when: "popup", defaults: ["shift+C"] },
        { id: "general.history", group: "general", labelMessage: "SC_ACTION_GENERAL_HISTORY", when: "popup", defaults: ["H"] },
        { id: "general.autoHistory", group: "general", labelMessage: "SC_ACTION_GENERAL_AUTO_HISTORY", when: "popup", defaults: ["shift+H"] },
        { id: "open.sendTo", group: "open", labelMessage: "SC_ACTION_OPEN_SEND_TO", when: "popup && image", defaults: ["S"] },
        { id: "open.sendToBackground", group: "open", labelMessage: "SC_ACTION_OPEN_SEND_TO_BACKGROUND", when: "popup && image", defaults: ["shift+S"] },
        { id: "open.tab", group: "open", labelMessage: "SC_ACTION_OPEN_TAB", when: "popup", defaults: ["O"] },
        { id: "open.backgroundTab", group: "open", labelMessage: "SC_ACTION_OPEN_BACKGROUND_TAB", when: "popup", defaults: ["shift+O", "ctrl+shift+O"] },
        { id: "open.window", group: "open", labelMessage: "SC_ACTION_OPEN_WINDOW", when: "visible", defaults: ["ctrl+O"] },
        { id: "general.preferences", group: "general", labelMessage: "SC_PREFS", when: "popup", defaults: ["P"] },
        { id: "media.mute", group: "media", labelMessage: "SC_ACTION_MEDIA_MUTE", when: "popup && video", defaults: ["M"] },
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

    // Message names for the keys that have a name rather than a character, and for modifiers.
    const KEY_LABEL_MESSAGES = {
        M1: "SC_KEY_MIDDLE_BUTTON", M3: "SC_KEY_BACK_BUTTON", M4: "SC_KEY_FORWARD_BUTTON",
        BS: "SC_KEY_BACKSPACE", Tab: "SC_KEY_TAB", Esc: "SC_KEY_ESC", Space: "SC_KEY_SPACE", Enter: "SC_KEY_ENTER",
        Ins: "SC_KEY_INSERT", Del: "SC_KEY_DELETE", Home: "SC_KEY_HOME", End: "SC_KEY_END",
        PgUp: "SC_KEY_PAGE_UP", PgDn: "SC_KEY_PAGE_DOWN", Left: "SC_KEY_LEFT", Up: "SC_KEY_UP", Right: "SC_KEY_RIGHT", Down: "SC_KEY_DOWN",
    };
    const MODIFIER_LABEL_MESSAGES = { ctrl: "SC_KEY_CTRL", shift: "SC_KEY_SHIFT", alt: "SC_KEY_ALT", meta: "SC_KEY_META" };
    const MAC_MODIFIER_LABEL_MESSAGES = { ...MODIFIER_LABEL_MESSAGES, alt: "SC_KEY_OPTION", meta: "SC_KEY_COMMAND" };

    // Human-readable chord text, e.g., "Ctrl+Shift+O", "Shift (tap)", "Middle click".  `localize`
    // looks up a message by name, with substitutions: (name, ...substitutions) → text.
    function formatChord(chord, { mac = false, localize }) {
        const { modifiers, key, tap } = splitChord(chord);
        const modifierLabel = modifier => localize((mac ? MAC_MODIFIER_LABEL_MESSAGES : MODIFIER_LABEL_MESSAGES)[modifier]);
        if (tap) return localize("SC_KEY_TAP", modifierLabel(key));
        const keyLabel = KEY_LABEL_MESSAGES[key] ? localize(KEY_LABEL_MESSAGES[key]) : key;
        return [...modifiers.map(modifierLabel), keyLabel].join("+");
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

    // Short, readable form of a when expression for the options page, e.g.,
    // "!album || singleArrowSeek" → "not Album, or Single-arrow seeking".  `localize` is as for
    // formatChord().
    function describeWhen(expression, localize) {
        const tokens = (expression || "").match(/&&|\|\||[!()]|[A-Za-z]+/g) || [];
        const flagLabel = token => Object.hasOwn(CONTEXTS, token) ? localize(CONTEXTS[token]) : token;
        const parts = [];
        for (let index = 0; index < tokens.length; index++) {
            const token = tokens[index];
            if (token === "&&") parts.push(" · ");
            else if (token === "||") parts.push(", " + localize("SC_CONTEXT_OR") + " ");
            // "not" wraps the flag, or the opening parenthesis, that follows it
            else if (token === "!") parts.push(localize("SC_CONTEXT_NOT", flagLabel(tokens[++index] ?? "")));
            else parts.push(flagLabel(token));
        }
        return parts.join("");
    }

    // Explains a binding's own context, in a sentence fragment: the matching default's note, or a
    // generic description for a narrowed binding that came from elsewhere (an import, say).
    // `localize` is as for formatChord().
    function bindingNote(actionId, binding, localize) {
        if (!binding.when) return "";
        const matchingDefault = actionById.get(actionId)?.defaults.find(entry =>
            typeof entry === "object" && normalizeChord(entry.key) === binding.key && entry.when === binding.when);
        return matchingDefault?.noteMessage ? localize(matchingDefault.noteMessage) : localize("SC_NOTE_ONLY_WHEN", describeWhen(binding.when, localize));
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

    // A binding's chord and `when` together: what sets it apart from the action's other bindings.
    const bindingIdentity = binding => binding.key + "\u0000" + binding.when;

    // Whether two lists hold the same bindings.  Order doesn't matter: it changes only the order
    // the shortcut editor lists them in.
    function bindingsEqual(firstList, secondList) {
        const firstIdentities = new Set(firstList.map(bindingIdentity));
        const secondIdentities = new Set(secondList.map(bindingIdentity));
        return firstIdentities.size === secondIdentities.size && [...firstIdentities].every(identity => secondIdentities.has(identity));
    }

    // Whether two sets of overrides store the same bindings for the same actions, in any order.
    function overridesEqual(first, second) {
        const actionIds = Object.keys(first);
        return actionIds.length === Object.keys(second).length && actionIds.every(actionId =>
            Object.hasOwn(second, actionId) && bindingsEqual(first[actionId].map(normalizeBinding), second[actionId].map(normalizeBinding)));
    }

    // Normalized once, and frozen, since callers share them.
    const defaultBindingsByAction = new Map([...actionById.values()].map(action =>
        [action.id, Object.freeze(action.defaults.map(entry => Object.freeze(normalizeBinding(entry))))]));

    function defaultBindings(actionId) {
        return defaultBindingsByAction.get(actionId);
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
                    const identity = bindingIdentity(binding);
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
                const entry = { action, binding, isActive: compileWhen(combineWhen(action.when, binding.when)) };
                if (!entriesByChord.has(binding.key)) entriesByChord.set(binding.key, []);
                entriesByChord.get(binding.key).push(entry);
            }
        }
        for (const entries of entriesByChord.values()) {
            entries.sort((first, second) => first.action.priority - second.action.priority);
        }

        const boundKeys = new Set([...entriesByChord.keys()].map(chord => splitChord(chord).key));

        return {
            bindingsFor: actionId => bindingsByAction.get(actionId) || [],
            entriesFor: chord => entriesByChord.get(chord) || [],
            chords: () => [...entriesByChord.keys()],
            usesKey: keyName => boundKeys.has(keyName),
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
    const groupIds = new Set(GROUPS.map(group => group.id));
    if (actionById.size !== ACTIONS.length) throw new Error("Duplicate action IDs in the registry");
    for (const action of ACTIONS) {
        if (!groupIds.has(action.group)) throw new Error(`Unknown group for ${action.id}: ${action.group}`);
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
        compactBinding,
        bindingsEqual,
        overridesEqual,
        splitChord,
        formatChord,
        compileWhen,
        describeWhen,
        bindingNote,
        defaultBindings,
        sanitizeOverrides,
        overridesFromBindings,
        createKeymap,
        analyzeOverlaps,
    };
})();
