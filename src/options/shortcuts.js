"use strict";

// The options page's shortcut editor.  It lists every action from common/keybindings.js by
// group, and lets the user search them, add bindings by pressing keys, remove bindings, and
// restore defaults.  It reports bindings that share a key with a higher-priority action, and
// offers to remove one side.  It edits a working copy; options.js saves `getOverrides()` with
// the rest of the settings.
//
// The overlap analysis in keybindings.js has two severities: a "conflict" (a binding that can
// never run) and an "overlap" (one that runs in some contexts but not others).  Users see
// overlaps as "shared" keys, since sharing a key across contexts is a feature, not a problem.
var ShortcutEditor = (() => {
    const isMac = /Mac/.test(navigator.platform);

    // Looks up a string in the extension's messages (_locales/*/messages.json), substituting
    // $1, $2, and so on.
    const localize = (name, ...substitutions) => chrome.i18n.getMessage(name, substitutions.map(String));
    const formatChord = chord => Keybindings.formatChord(chord, { mac: isMac, localize });
    const actionLabel = action => localize(action.labelMessage, ...(action.labelSubstitutions || []));
    const groupLabel = group => localize(group.labelMessage);
    // "A", "A and B", "A and B and C"
    const joinWithAnd = items => items.reduce((joined, item) => joined === null ? item : localize("SC_EDITOR_LIST_AND", joined, item), null) ?? "";

    let savedOverrides = {};
    // action ID → [{ key, when }], for every known action
    let workingBindings = new Map();
    // overrides for actions this version doesn't know (written by a newer version), kept as-is
    let unknownOverrides = {};
    let recording = null;
    let chordFilter = null;
    let elements = {};
    // the latest overlap analysis, indexed by the action on each side of every finding: the action
    // whose binding is shadowed, and the actions whose same binding takes priority over it
    let shadowedFindingsByAction = new Map();
    let winningFindingsByAction = new Map();
    // action ID → whether the user expanded (true) or collapsed (false) its issues; forgotten
    // whenever the status menu changes, so that menu's default applies again
    let issuesOpenByAction = new Map();
    let lastStatusFilter = null;

    function element(tag, attributes = {}, children = []) {
        const node = document.createElement(tag);
        for (const [name, value] of Object.entries(attributes)) {
            if (value === undefined || value === false) continue;
            if (name === "text") node.textContent = value;
            else if (name === "className") node.className = value;
            else if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
            else node.setAttribute(name, value === true ? "" : value);
        }
        for (const child of [].concat(children)) {
            if (child) node.append(child);
        }
        return node;
    }

    // A record button: a red dot, which becomes a stop square (class "listening") while it
    // listens for a key.  Used beside the search field and in each action row.  With a label,
    // the label comes first, and the icon gets a wrapper that draws the search field's divider
    // between them.
    function recordButton({ className = "", label, title, onclick }) {
        // drawn with CSS
        const icon = element("span", { className: "shortcut-record-icon" });
        return element("button", {
            type: "button",
            className: ("shortcut-record-button " + className).trim(),
            title,
            "aria-label": label ? undefined : title,
            onclick,
        }, label
            ? [element("span", { className: "shortcut-record-label shortcut-before-divider", text: label }), element("span", { className: "shortcut-record-glyph" }, [icon])]
            : [icon]);
    }

    // A listening field: a read-only text field showing the listening prompt, with a stop
    // button inside its trailing edge, matching the search field while it listens.
    function listeningField(description, onStop) {
        const stopButton = recordButton({ className: "listening", title: localize("SC_EDITOR_STOP_LISTENING"), onclick: onStop });
        return element("span", { className: "shortcut-field shortcut-recorder" }, [
            element("input", { type: "text", readonly: true, className: "recording", placeholder: localize("SC_EDITOR_LISTENING_PROMPT"), "aria-label": description }),
            element("span", { className: "shortcut-field-accessories" }, [stopButton]),
        ]);
    }

    function init(container) {
        elements.search = element("input", {
            type: "search",
            id: "shortcut_search",
            placeholder: localize("SC_EDITOR_SEARCH_PLACEHOLDER"),
            oninput: () => {
                chordFilter = null;
                render();
            },
        });
        elements.clearSearch = element("button", {
            type: "button",
            className: "shortcut-search-clear shortcut-before-divider",
            title: localize("SC_EDITOR_CLEAR_SEARCH"),
            text: "×",
            onclick: () => {
                stopRecording();
                elements.search.value = "";
                elements.search.dispatchEvent(new Event("input"));
                elements.search.focus();
            },
        });
        elements.recordSearch = recordButton({
            className: "shortcut-record-search",
            title: localize("SC_EDITOR_KEY_SEARCH_TITLE"),
            onclick: () => recording?.forSearch ? finishRecording(null) : startRecording({ forSearch: true }),
        });
        elements.actionFilter = filterMenu("shortcut_action_filter", localize("SC_EDITOR_ACTION_FILTER_TITLE"), ACTION_FILTERS);
        elements.shortcutFilter = filterMenu("shortcut_status_filter", localize("SC_EDITOR_STATUS_FILTER_TITLE"), SHORTCUT_FILTERS);
        // the counts of conflicting and shared shortcuts, on their own line under the toolbar
        elements.summary = element("div", { className: "shortcut-summary" });
        elements.clearFilters = element("button", {
            type: "button",
            className: "shortcut-clear-filters",
            title: localize("SC_EDITOR_CLEAR_FILTERS_TITLE"),
            text: localize("SC_EDITOR_CLEAR_FILTERS"),
            onclick: clearFilters,
        });
        elements.list = element("div", { className: "shortcut-list" });
        container.append(
            element("div", { className: "shortcut-toolbar" }, [
                // a wrapper positions the clear and key-search buttons over the field's trailing padding
                elements.searchField = element("span", { className: "shortcut-field shortcut-search" }, [
                    elements.search,
                    element("span", { className: "shortcut-field-accessories" }, [elements.clearSearch, elements.recordSearch]),
                ]),
                elements.actionFilter,
                elements.shortcutFilter,
                element("span", { className: "shortcut-toolbar-spacer" }),
                elements.clearFilters,
            ]),
            elements.summary,
            elements.list,
            element("div", { className: "shortcut-reset-section" }, [
                element("h4", { className: "shortcut-heading", text: localize("SC_EDITOR_RESET_HEADING") }),
                element("p", { text: localize("SC_EDITOR_RESET_DESCRIPTION") }),
                element("button", { type: "button", className: "shortcut-reset-all", text: localize("SC_EDITOR_RESET_ALL"), onclick: resetAll }),
            ]),
        );
    }

    function load(overrides) {
        savedOverrides = Keybindings.sanitizeOverrides(overrides);
        const keymap = Keybindings.createKeymap(savedOverrides);
        workingBindings = new Map(Keybindings.ACTIONS.map(action => [action.id, keymap.bindingsFor(action.id).map(binding => ({ ...binding }))]));
        unknownOverrides = Object.fromEntries(Object.entries(savedOverrides).filter(([actionId]) => !Keybindings.getAction(actionId)));
        stopRecording();
        render();
        reportChanges();
    }

    function getOverrides() {
        const bindingsByAction = Object.fromEntries([...workingBindings].map(([actionId, bindings]) => [actionId, bindings.map(Keybindings.compactBinding)]));
        return { ...unknownOverrides, ...Keybindings.overridesFromBindings(bindingsByAction) };
    }

    function isModified(actionId) {
        const defaults = Keybindings.defaultBindings(actionId);
        const bindings = workingBindings.get(actionId);
        return bindings.length !== defaults.length || bindings.some((binding, index) => binding.key !== defaults[index].key || binding.when !== defaults[index].when);
    }

    // Tells the options page whether there are unsaved shortcut changes, so it can highlight Save.
    function reportChanges() {
        const hasUnsavedChanges = JSON.stringify(getOverrides()) !== JSON.stringify(savedOverrides);
        if (hasUnsavedChanges) input_changes.keybindings = true;
        else delete input_changes.keybindings;
        $("save_button").classList.toggle("alert", !!Object.keys(input_changes).length);
    }

    function updateBindings(actionId, bindings) {
        workingBindings.set(actionId, bindings);
        render();
        reportChanges();
    }

    // Adds a binding, unless the action already has it.  Returns whether it was added.
    function addBinding(actionId, chord) {
        const bindings = workingBindings.get(actionId);
        if (bindings.some(binding => binding.key === chord)) return false;
        updateBindings(actionId, [...bindings, { key: chord, when: "" }]);
        return true;
    }

    // Briefly highlights a binding the action already has, when it's recorded again.
    function flashBinding(actionId, chord) {
        const rowElement = [...elements.list.querySelectorAll(".shortcut-row")].find(candidate => candidate.dataset.action === actionId);
        const chip = [...(rowElement?.querySelectorAll(".shortcut-chip") || [])].find(candidate => candidate.dataset.chord === chord);
        if (!chip) return;
        chip.classList.remove("flash");
        // restart the animation if it's still running
        void chip.offsetWidth;
        chip.classList.add("flash");
        chip.addEventListener("animationend", () => chip.classList.remove("flash"), { once: true });
    }

    function removeBinding(actionId, chord) {
        updateBindings(actionId, workingBindings.get(actionId).filter(binding => binding.key !== chord));
    }

    function resetAction(actionId) {
        updateBindings(actionId, Keybindings.defaultBindings(actionId));
    }

    function resetAll() {
        if (!confirm(localize("SC_EDITOR_RESET_ALL_CONFIRM"))) return;
        for (const action of Keybindings.ACTIONS) workingBindings.set(action.id, Keybindings.defaultBindings(action.id));
        unknownOverrides = {};
        render();
        reportChanges();
    }

    // MARK: ---- Filtering ----

    const hasBindings = actionId => workingBindings.get(actionId).length > 0;

    // Whether the action is on either side of a finding, optionally of one severity.
    function isInvolved(actionId, severity) {
        const findings = [...(shadowedFindingsByAction.get(actionId) || []), ...(winningFindingsByAction.get(actionId) || [])];
        return findings.some(finding => !severity || finding.severity === severity);
    }

    // The two filter menus' options, in order.  `null` is a separator.  The first option of each
    // menu filters nothing, and is its default.  An action is listed when it matches both menus
    // and the search.
    const ACTION_FILTERS = [
        { value: "all", labelMessage: "SC_EDITOR_FILTER_ALL", matches: () => true },
        { value: "modified", labelMessage: "SC_EDITOR_FILTER_MODIFIED", matches: actionId => isModified(actionId) },
        { value: "default", labelMessage: "SC_EDITOR_FILTER_DEFAULT", matches: actionId => !isModified(actionId) },
    ];
    const SHORTCUT_FILTERS = [
        { value: "any", labelMessage: "SC_EDITOR_FILTER_ANY_STATUS", matches: () => true },
        null,
        { value: "unset", labelMessage: "SC_EDITOR_FILTER_NOT_SET", matches: actionId => !hasBindings(actionId) },
        { value: "set", labelMessage: "SC_EDITOR_FILTER_SET", matches: actionId => hasBindings(actionId) },
        null,
        { value: "unique", labelMessage: "SC_EDITOR_FILTER_UNIQUE", matches: actionId => hasBindings(actionId) && !isInvolved(actionId) },
        { value: "conflicting", labelMessage: "SC_EDITOR_FILTER_CONFLICTING", matches: actionId => isInvolved(actionId, "conflict") },
        { value: "shared", labelMessage: "SC_EDITOR_FILTER_SHARED", matches: actionId => isInvolved(actionId, "overlap") },
        { value: "reused", labelMessage: "SC_EDITOR_FILTER_REUSED", matches: actionId => isInvolved(actionId) },
    ];

    function filterMenu(id, description, filters) {
        const options = filters.map(filter => filter ? element("option", { value: filter.value, text: localize(filter.labelMessage) }) : element("hr"));
        return element("select", { id, title: description, "aria-label": description, onchange: render }, options);
    }

    function selectedFilter(menu, filters) {
        return filters.find(filter => filter?.value === menu.value) ?? filters[0];
    }

    function clearFilters() {
        stopRecording();
        elements.actionFilter.selectedIndex = 0;
        elements.shortcutFilter.selectedIndex = 0;
        chordFilter = null;
        elements.search.value = "";
        render();
    }

    function showShortcutStatus(value) {
        elements.shortcutFilter.value = value;
        render();
    }

    function matchesFilters(action) {
        if (!selectedFilter(elements.actionFilter, ACTION_FILTERS).matches(action.id)) return false;
        if (!selectedFilter(elements.shortcutFilter, SHORTCUT_FILTERS).matches(action.id)) return false;
        const bindings = workingBindings.get(action.id);
        if (chordFilter) return bindings.some(binding => binding.key === chordFilter);
        const query = elements.search.value.trim().toLowerCase();
        if (!query) return true;
        const group = Keybindings.GROUPS.find(candidate => candidate.id === action.group);
        const searchableText = [actionLabel(action), groupLabel(group), ...bindings.flatMap(binding => [binding.key, formatChord(binding.key)])].join("  ").toLowerCase();
        return query.split(/\s+/).every(word => searchableText.includes(word));
    }

    // MARK: ---- Rendering ----

    function isDefaultBinding(actionId, chord) {
        return Keybindings.defaultBindings(actionId).some(binding => binding.key === chord);
    }

    // Finds the bindings that share a key with a higher-priority action.  Overlaps where every
    // binding involved is a default are left out, because the defaults are designed that way.
    function analyze() {
        const settings = { singleArrowSeek: !!$("hz_singleArrowTimeJumpInAlbum")?.checked };
        const findings = Keybindings.analyzeOverlaps(Keybindings.createKeymap(getOverrides()), settings)
            .filter(finding => finding.severity === "conflict" ||
                !isDefaultBinding(finding.actionId, finding.chord) ||
                finding.shadowedBy.some(winnerId => !isDefaultBinding(winnerId, finding.chord)));
        const activationTrigger = document.querySelector('[name="hz_actTrigger"]')?.value;
        for (const [actionId, bindings] of workingBindings) {
            if (bindings.some(binding => binding.key === activationTrigger)) {
                findings.push({ chord: activationTrigger, actionId, severity: "conflict", shadowedBy: [], isActivationTrigger: true });
            }
        }
        shadowedFindingsByAction = new Map();
        winningFindingsByAction = new Map();
        for (const finding of findings) {
            if (!shadowedFindingsByAction.has(finding.actionId)) shadowedFindingsByAction.set(finding.actionId, []);
            shadowedFindingsByAction.get(finding.actionId).push(finding);
            for (const winnerId of finding.shadowedBy) {
                if (!winningFindingsByAction.has(winnerId)) winningFindingsByAction.set(winnerId, []);
                winningFindingsByAction.get(winnerId).push(finding);
            }
        }
        renderSummary(findings);
    }

    // Counts the keys involved in conflicts and in sharing.  Each count is a link that sets the
    // shortcut status menu, listing every action on both sides.
    function renderSummary(findings) {
        const keyCount = severity => new Set(findings.filter(finding => finding.severity === severity).map(finding => finding.chord)).size;
        const conflictingKeyCount = keyCount("conflict");
        const sharedKeyCount = keyCount("overlap");
        const links = [];
        if (conflictingKeyCount) {
            links.push(element("button", {
                type: "button",
                className: "shortcut-summary-link conflicting",
                title: localize("SC_EDITOR_SHOW_CONFLICTING"),
                text: localize(conflictingKeyCount === 1 ? "SC_EDITOR_CONFLICTING_SHORTCUT" : "SC_EDITOR_CONFLICTING_SHORTCUTS", conflictingKeyCount),
                onclick: () => showShortcutStatus("conflicting"),
            }));
        }
        if (sharedKeyCount) {
            links.push(element("button", {
                type: "button",
                className: "shortcut-summary-link shared",
                title: localize("SC_EDITOR_SHOW_SHARED"),
                text: localize(sharedKeyCount === 1 ? "SC_EDITOR_SHARED_SHORTCUT" : "SC_EDITOR_SHARED_SHORTCUTS", sharedKeyCount),
                onclick: () => showShortcutStatus("shared"),
            }));
        }
        elements.summary.replaceChildren(...links.flatMap((link, index) => index ? [" · ", link] : [link]));
    }

    // Tints a filter menu while it narrows the list, and enables Clear Filters while anything
    // (either menu, the search text, or a key search) narrows it.
    function updateFilterState() {
        for (const menu of [elements.actionFilter, elements.shortcutFilter]) {
            menu.classList.toggle("filtering", menu.selectedIndex > 0);
        }
        const isFiltering = elements.actionFilter.selectedIndex > 0 || elements.shortcutFilter.selectedIndex > 0 ||
            !!chordFilter || !!elements.search.value.trim();
        elements.clearFilters.disabled = !isFiltering;
    }

    // Marks the search field while it filters the list, and shows the clear button when there's
    // something to clear.
    function updateSearchState() {
        const isFiltering = !!chordFilter || !!elements.search.value.trim();
        elements.clearSearch.hidden = !isFiltering;
        elements.search.classList.toggle("filtering", isFiltering);
        elements.search.classList.toggle("recording", !!recording?.forSearch);
        // the record icon becomes a stop icon while listening for the key
        const isListening = !!recording?.forSearch;
        elements.recordSearch.classList.toggle("listening", isListening);
        elements.recordSearch.title = localize(isListening ? "SC_EDITOR_STOP_LISTENING" : "SC_EDITOR_KEY_SEARCH_TITLE");
        elements.recordSearch.setAttribute("aria-label", localize(isListening ? "SC_EDITOR_STOP_LISTENING" : "SC_EDITOR_KEY_SEARCH_LABEL"));
    }

    function render() {
        if (elements.shortcutFilter.value !== lastStatusFilter) {
            lastStatusFilter = elements.shortcutFilter.value;
            issuesOpenByAction.clear();
        }
        analyze();
        updateFilterState();
        updateSearchState();
        const groups = Keybindings.GROUPS.map(group => {
            const rows = Keybindings.ACTIONS.filter(action => action.group === group.id && matchesFilters(action)).map(renderRow);
            if (!rows.length) return null;
            return element("div", { className: "shortcut-group" }, [element("h5", { className: "shortcut-heading", text: groupLabel(group) }), ...rows]);
        });
        elements.list.replaceChildren(...groups.filter(Boolean));
        if (!elements.list.childElementCount) {
            elements.list.append(element("p", { className: "shortcut-empty", text: localize("SC_EDITOR_NO_MATCHES") }));
        }
    }

    function renderRow(action) {
        const modified = isModified(action.id);
        const chips = workingBindings.get(action.id).map(binding => renderChip(action, binding));
        const isRecordingHere = recording && !recording.forSearch && recording.actionId === action.id;
        return element("div", { className: "shortcut-row" + (modified ? " modified" : ""), "data-action": action.id }, [
            // shown only for modified actions, so it doubles as the "modified" marker
            element("button", {
                type: "button",
                className: "shortcut-reset",
                title: localize("SC_EDITOR_RESET_ACTION"),
                text: "↺",
                disabled: !modified,
                onclick: () => resetAction(action.id),
            }),
            element("div", { className: "shortcut-label" }, [
                element("span", { text: actionLabel(action) }),
                action.when && element("span", { className: "shortcut-context", text: Keybindings.describeWhen(action.when, localize) }),
            ]),
            element("div", { className: "shortcut-bindings-cell" }, [
                element("div", { className: "shortcut-bindings" }, [
                    ...chips,
                    isRecordingHere ? rowListeningField(action) : rowRecordButton(action),
                ]),
                renderBindingNotes(action),
            ]),
            renderIssues(action),
        ]);
    }

    // The status filters that show actions by their issues; each expands every issues section.
    const ISSUE_FILTERS = new Set(["conflicting", "shared", "reused"]);

    // A row's conflicts and shared keys, in a disclosure headed "Issues (⚠ Conflicts (n) • Shared (n))",
    // with a count only for the kinds the action has.  It starts collapsed, or expanded while the
    // status menu shows actions by their issues; the user's choice lasts until that menu changes.
    function renderIssues(action) {
        const findings = shadowedFindingsByAction.get(action.id) || [];
        const conflicts = findings.filter(finding => finding.severity === "conflict");
        const shared = findings.filter(finding => finding.severity !== "conflict");
        if (!findings.length) return null;

        const counts = [
            conflicts.length && element("span", { className: "shortcut-issues-conflicts", text: localize("SC_EDITOR_ISSUES_CONFLICTS", conflicts.length) }),
            shared.length && element("span", { className: "shortcut-issues-shared", text: localize("SC_EDITOR_ISSUES_SHARED", shared.length) }),
        ].filter(Boolean);
        // the heading's message wraps the counts, e.g., "Issues ($1)"; split it around them
        const [headingStart, headingEnd = ""] = localize("SC_EDITOR_ISSUES", "\u0000").split("\u0000");
        const summary = element("summary", {}, [
            headingStart,
            ...counts.flatMap((count, index) => index ? [" ⋅ ", count] : [count]),
            headingEnd,
        ]);

        return element("details", {
            className: "shortcut-issues",
            open: issuesOpenByAction.get(action.id) ?? ISSUE_FILTERS.has(elements.shortcutFilter.value),
            ontoggle: event => issuesOpenByAction.set(action.id, event.currentTarget.open),
        }, [
            summary,
            ...conflicts.map(finding => renderFinding(action, finding)),
            ...shared.map(finding => renderFinding(action, finding)),
        ]);
    }

    // A caption under the shortcuts, for each binding with its own context, naming its key, e.g.,
    // "Right: in albums, only when … is on."
    function renderBindingNotes(action) {
        const notes = workingBindings.get(action.id)
            .filter(binding => binding.when)
            .map(binding => element("div", { text: localize("SC_EDITOR_BINDING_NOTE", formatChord(binding.key), Keybindings.bindingNote(action.id, binding, localize)) }));
        return notes.length ? element("div", { className: "shortcut-binding-notes" }, notes) : null;
    }

    function rowRecordButton(action) {
        return recordButton({ className: "shortcut-add", label: localize("SC_EDITOR_ADD"), title: localize("SC_EDITOR_ADD_TITLE"), onclick: () => startRecording({ actionId: action.id }) });
    }

    function rowListeningField(action) {
        return listeningField(localize("SC_EDITOR_NEW_SHORTCUT_FOR", quotedLabel(action.id)), () => finishRecording(null));
    }

    const quotedLabel = actionId => localize("SC_EDITOR_QUOTED", actionLabel(Keybindings.getAction(actionId)));

    function renderFinding(action, finding) {
        const chordText = formatChord(finding.chord);
        if (finding.isActivationTrigger) {
            return element("div", { className: "shortcut-finding conflict" }, [
                element("span", { text: localize("SC_EDITOR_ACTIVATION_KEY_CONFLICT", chordText) }),
                element("span", { className: "shortcut-finding-actions" }, [
                    element("button", { type: "button", text: localize("SC_EDITOR_REMOVE_HERE", chordText), onclick: () => removeBinding(action.id, finding.chord) }),
                ]),
            ]);
        }
        const winners = joinWithAnd(finding.shadowedBy.map(quotedLabel));
        const isPlural = finding.shadowedBy.length > 1;
        const message = finding.severity === "conflict"
            ? localize(isPlural ? "SC_EDITOR_CONFLICT_MANY" : "SC_EDITOR_CONFLICT_ONE", chordText, winners)
            : localize(isPlural ? "SC_EDITOR_SHARED_MANY" : "SC_EDITOR_SHARED_ONE", chordText, winners);
        return element("div", { className: "shortcut-finding " + finding.severity }, [

            element("span", { text: message }),

            element("span", { className: "shortcut-finding-actions" }, [

                element("button", { type: "button", text: localize("SC_EDITOR_REMOVE_HERE", chordText), onclick: () => removeBinding(action.id, finding.chord) }),
                ...finding.shadowedBy.map(winnerId => element("button", {
                    type: "button",
                    text: localize("SC_EDITOR_REMOVE_FROM", quotedLabel(winnerId)),
                    onclick: () => removeBinding(winnerId, finding.chord),
                })),
            ]),
        ]);
    }

    function renderChip(action, binding) {
        const notes = [];
        const classes = ["shortcut-chip"];
        const shadowedFinding = (shadowedFindingsByAction.get(action.id) || []).find(finding => finding.chord === binding.key);
        if (shadowedFinding) classes.push(shadowedFinding.severity);
        const winningFindings = (winningFindingsByAction.get(action.id) || []).filter(finding => finding.chord === binding.key);
        if (winningFindings.length) {
            classes.push("takes-priority");
            notes.push(localize("SC_EDITOR_TAKES_PRIORITY", joinWithAnd(winningFindings.map(finding => quotedLabel(finding.actionId)))));
        }
        return element("span", { className: classes.join(" "), "data-chord": binding.key, title: notes.join("\n") || undefined }, [
            element("kbd", { text: formatChord(binding.key) }),
            element("button", { type: "button", className: "shortcut-remove", title: localize("SC_EDITOR_REMOVE"), text: "×", onclick: () => removeBinding(action.id, binding.key) }),
        ]);
    }

    // MARK: ---- Recording key presses ----

    const MOUSE_BUTTONS = new Set([1, 3, 4]);
    let swallowsMouseRelease = false;
    // a modifier pressed by itself during recording; releasing it untouched records a tap
    let pendingTap = null;

    function startRecording(target) {
        stopRecording();
        recording = target;
        if (target.forSearch) {
            elements.search.value = "";
            elements.search.placeholder = localize("SC_EDITOR_LISTENING_PROMPT");
            updateSearchState();
        } else {
            render();
            elements.list.querySelector(".shortcut-recorder input")?.focus();
        }
        // capture phase on window, ahead of the page's own shortcuts (such as Ctrl+S to save)
        pendingTap = null;
        window.addEventListener("keydown", onRecordKeyDown, true);
        window.addEventListener("keyup", onRecordKeyUp, true);
        window.addEventListener("mousedown", onRecordMouseDown, true);
        window.addEventListener("mouseup", swallowMouseRelease, true);
        window.addEventListener("auxclick", swallowMouseRelease, true);
    }

    function stopRecording({ keepSwallowingRelease = false } = {}) {
        if (recording?.forSearch) {
            elements.search.placeholder = localize("SC_EDITOR_SEARCH_PLACEHOLDER");
        }
        recording = null;
        if (elements.search) updateSearchState();
        window.removeEventListener("keydown", onRecordKeyDown, true);
        window.removeEventListener("keyup", onRecordKeyUp, true);
        window.removeEventListener("mousedown", onRecordMouseDown, true);
        swallowsMouseRelease = keepSwallowingRelease;
        if (!keepSwallowingRelease) {
            window.removeEventListener("mouseup", swallowMouseRelease, true);
            window.removeEventListener("auxclick", swallowMouseRelease, true);
        }
    }

    function finishRecording(chord, { byMouse = false } = {}) {
        const target = recording;
        // nothing is listening (a stale stop button, say)
        if (!target) return;
        stopRecording({ keepSwallowingRelease: byMouse });
        if (target.forSearch) {
            if (chord) {
                chordFilter = chord;
                elements.search.value = formatChord(chord);
                render();
            }
            return;
        }
        // Whatever happens next, the row's record button replaces its listening field.  Only that
        // field changes, not the whole list, so a press that cancelled it (on another row's record
        // button, say) still lands on its target.  A newly added binding then re-renders the row.
        const field = elements.list.querySelector(".shortcut-recorder");
        field?.replaceWith(rowRecordButton(Keybindings.getAction(target.actionId)));
        if (chord && !addBinding(target.actionId, chord)) {
            flashBinding(target.actionId, chord);
        }
    }

    function onRecordKeyDown(e) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.repeat) return;
        if (shortcut.isModifier(e)) {
            const [modifier, combination] = shortcut.key(e);
            pendingTap = combination === modifier && !e.metaKey ? modifier : null;
            return;
        }
        pendingTap = null;
        // every key is recorded, Esc included; the stop button cancels
        finishRecording(shortcut.chord(e) || null);
    }

    function onRecordKeyUp(e) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (pendingTap && shortcut.key(e)[0] === pendingTap) finishRecording(pendingTap);
    }

    function onRecordMouseDown(e) {
        const isOnTarget = recording.forSearch ? elements.searchField.contains(e.target) : !!e.target.closest?.(".shortcut-recorder");
        if (isOnTarget && MOUSE_BUTTONS.has(e.button)) {
            e.preventDefault();
            e.stopImmediatePropagation();
            finishRecording(shortcut.chord(e) || null, { byMouse: true });
        } else if (!isOnTarget) {
            finishRecording(null);
        }
    }

    // Keeps the back and forward buttons from navigating away, and the middle button from
    // opening anything, while they're being recorded.  After a recording made with the mouse,
    // this lasts until that button's auxclick, the last event of the press.
    function swallowMouseRelease(e) {
        if (!MOUSE_BUTTONS.has(e.button)) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.type === "auxclick" && swallowsMouseRelease) {
            swallowsMouseRelease = false;
            window.removeEventListener("mouseup", swallowMouseRelease, true);
            window.removeEventListener("auxclick", swallowMouseRelease, true);
        }
    }

    return { init, load, getOverrides, render };
})();
