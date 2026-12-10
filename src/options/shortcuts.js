"use strict";

// The options page's shortcut editor.  It lists every action from common/keybindings.js by
// group, and lets the user search them, add bindings by pressing keys, remove bindings, and
// restore defaults.  It reports bindings that share a key with a higher-priority action, and
// offers to remove one side.  It edits a working copy; options.js saves `getOverrides()` with
// the rest of the settings.
var ShortcutEditor = (() => {
    const isMac = /Mac/.test(navigator.platform);
    const formatChord = chord => Keybindings.formatChord(chord, { mac: isMac });

    let savedOverrides = {};
    // action ID → [{ key, when }], for every known action
    let workingBindings = new Map();
    // overrides for actions this version doesn't know (written by a newer version), kept as-is
    let unknownOverrides = {};
    let recording = null;
    let chordFilter = null;
    let elements = {};
    // the latest overlap analysis: shadowed bindings, and the bindings that shadow them
    let findingsByAction = new Map();
    let sharingByAction = new Map();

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

    function init(container) {
        elements.search = element("input", {
            type: "search",
            id: "shortcut_search",
            placeholder: "Search actions or keys",
            oninput: () => {
                chordFilter = null;
                elements.recordSearch.classList.remove("active");
                render();
            },
        });
        elements.recordSearch = element("button", {
            type: "button",
            className: "shortcut-record-search",
            title: "Find the actions bound to a key: click, then press the key",
            text: "⌨",
            onclick: () => startRecording({ forSearch: true }),
        });
        elements.modifiedOnly = element("input", { type: "checkbox", id: "shortcut_modified_only", onchange: render });
        elements.problemsOnly = element("input", { type: "checkbox", id: "shortcut_problems_only", onchange: render });
        elements.summary = element("span", { className: "shortcut-summary" });
        elements.list = element("div", { className: "shortcut-list" });
        container.append(
            element("div", { className: "shortcut-toolbar" }, [
                elements.search,
                elements.recordSearch,
                element("label", {}, [elements.modifiedOnly, " Changed only"]),
                element("label", {}, [elements.problemsOnly, " Conflicts and overlaps only"]),
                elements.summary,
                element("span", { className: "shortcut-toolbar-spacer" }),
                element("button", { type: "button", className: "shortcut-reset-all", text: "Restore all defaults", onclick: resetAll }),
            ]),
            elements.list,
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
        const isChanged = JSON.stringify(getOverrides()) !== JSON.stringify(savedOverrides);
        if (isChanged) input_changes.keybindings = true;
        else delete input_changes.keybindings;
        $("save_button").classList.toggle("alert", !!Object.keys(input_changes).length);
    }

    function updateBindings(actionId, bindings) {
        workingBindings.set(actionId, bindings);
        render();
        reportChanges();
    }

    function addBinding(actionId, chord) {
        const bindings = workingBindings.get(actionId);
        if (bindings.some(binding => binding.key === chord)) return;
        updateBindings(actionId, [...bindings, { key: chord, when: "" }]);
    }

    function removeBinding(actionId, chord) {
        updateBindings(actionId, workingBindings.get(actionId).filter(binding => binding.key !== chord));
    }

    function resetAction(actionId) {
        updateBindings(actionId, Keybindings.defaultBindings(actionId));
    }

    function resetAll() {
        if (!confirm("Restore the default shortcuts for every action?")) return;
        for (const action of Keybindings.ACTIONS) workingBindings.set(action.id, Keybindings.defaultBindings(action.id));
        unknownOverrides = {};
        render();
        reportChanges();
    }

    // ---- Filtering ----

    function matchesFilters(action) {
        if (elements.modifiedOnly.checked && !isModified(action.id)) return false;
        if (elements.problemsOnly.checked && !findingsByAction.has(action.id) && !sharingByAction.has(action.id)) return false;
        const bindings = workingBindings.get(action.id);
        if (chordFilter) return bindings.some(binding => binding.key === chordFilter);
        const query = elements.search.value.trim().toLowerCase();
        if (!query) return true;
        const group = Keybindings.GROUPS.find(candidate => candidate.id === action.group);
        const searchableText = [action.label, group.label, ...bindings.flatMap(binding => [binding.key, formatChord(binding.key)])].join("  ").toLowerCase();
        return query.split(/\s+/).every(word => searchableText.includes(word));
    }

    // ---- Rendering ----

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
        findingsByAction = new Map();
        sharingByAction = new Map();
        for (const finding of findings) {
            if (!findingsByAction.has(finding.actionId)) findingsByAction.set(finding.actionId, []);
            findingsByAction.get(finding.actionId).push(finding);
            for (const winnerId of finding.shadowedBy) {
                if (!sharingByAction.has(winnerId)) sharingByAction.set(winnerId, []);
                sharingByAction.get(winnerId).push(finding);
            }
        }
        const conflictCount = findings.filter(finding => finding.severity === "conflict").length;
        const overlapCount = findings.length - conflictCount;
        const parts = [];
        if (conflictCount) parts.push(`${conflictCount} conflict${conflictCount === 1 ? "" : "s"}`);
        if (overlapCount) parts.push(`${overlapCount} overlap${overlapCount === 1 ? "" : "s"}`);
        elements.summary.textContent = parts.length ? "⚠ " + parts.join(" · ") : "";
        elements.summary.classList.toggle("has-conflicts", conflictCount > 0);
    }

    function render() {
        analyze();
        const groups = Keybindings.GROUPS.map(group => {
            const rows = Keybindings.ACTIONS.filter(action => action.group === group.id && matchesFilters(action)).map(renderRow);
            if (!rows.length) return null;
            return element("div", { className: "shortcut-group" }, [element("h5", { text: group.label }), ...rows]);
        });
        elements.list.replaceChildren(...groups.filter(Boolean));
        if (!elements.list.childElementCount) {
            elements.list.append(element("p", { className: "shortcut-empty", text: "No actions match." }));
        }
    }

    function renderRow(action) {
        const modified = isModified(action.id);
        const chips = workingBindings.get(action.id).map(binding => renderChip(action, binding));
        const isRecordingHere = recording && !recording.forSearch && recording.actionId === action.id;
        return element("div", { className: "shortcut-row" + (modified ? " modified" : ""), "data-action": action.id }, [
            element("div", { className: "shortcut-label" }, [
                element("span", { text: action.label }),
                action.when && element("span", { className: "shortcut-context", text: Keybindings.describeWhen(action.when) }),
            ]),
            element("div", { className: "shortcut-bindings" }, [
                ...chips,
                isRecordingHere
                    ? element("span", { className: "shortcut-chip recording", tabindex: "0", text: "Press a key or mouse button, or tap a modifier (Esc cancels)" })
                    : element("button", { type: "button", className: "shortcut-add", title: "Add a shortcut", text: "+", onclick: () => startRecording({ actionId: action.id }) }),
            ]),
            element("button", {
                type: "button",
                className: "shortcut-reset",
                title: "Restore this action's default shortcuts",
                text: "↺",
                disabled: !modified,
                onclick: () => resetAction(action.id),
            }),
            ...(findingsByAction.get(action.id) || []).map(finding => renderFinding(action, finding)),
        ]);
    }

    const quotedLabel = actionId => `“${Keybindings.getAction(actionId).label}”`;

    function renderFinding(action, finding) {
        const chordText = formatChord(finding.chord);
        if (finding.isActivationTrigger) {
            return element("div", { className: "shortcut-finding conflict" }, [
                element("span", { text: `${chordText} never runs this action: holding that key activates pop-ups, so tapping it can't be a shortcut.` }),
                element("button", { type: "button", text: `Remove ${chordText} here`, onclick: () => removeBinding(action.id, finding.chord) }),
            ]);
        }
        const winners = finding.shadowedBy.map(quotedLabel).join(" and ");
        const message = finding.severity === "conflict"
            ? `${chordText} never runs this action: ${winners} has priority wherever it applies.`
            : `${chordText} runs ${winners} instead where both apply.`;
        return element("div", { className: "shortcut-finding " + finding.severity }, [
            element("span", { text: message }),
            element("button", { type: "button", text: `Remove ${chordText} here`, onclick: () => removeBinding(action.id, finding.chord) }),
            ...finding.shadowedBy.map(winnerId => element("button", {
                type: "button",
                text: `Remove it from ${quotedLabel(winnerId)}`,
                onclick: () => removeBinding(winnerId, finding.chord),
            })),
        ]);
    }

    function renderChip(action, binding) {
        const notes = [];
        const classes = ["shortcut-chip"];
        if (binding.when) {
            classes.push("narrowed");
            notes.push(`Only when: ${Keybindings.describeWhen(binding.when)}`);
        }
        const ownFinding = (findingsByAction.get(action.id) || []).find(finding => finding.chord === binding.key);
        if (ownFinding) classes.push(ownFinding.severity);
        const sharedWith = (sharingByAction.get(action.id) || []).filter(finding => finding.chord === binding.key);
        if (sharedWith.length) {
            classes.push("shared");
            notes.push(`Takes priority over ${sharedWith.map(finding => quotedLabel(finding.actionId)).join(" and ")}`);
        }
        return element("span", { className: classes.join(" "), title: notes.join("\n") || undefined }, [
            element("kbd", { text: formatChord(binding.key) }),
            element("button", { type: "button", className: "shortcut-remove", title: "Remove", text: "×", onclick: () => removeBinding(action.id, binding.key) }),
        ]);
    }

    // ---- Recording key presses ----

    const MOUSE_BUTTONS = new Set([1, 3, 4]);
    let swallowsMouseRelease = false;
    // a modifier pressed by itself during recording; releasing it untouched records a tap
    let pendingTap = null;

    function startRecording(target) {
        stopRecording();
        recording = target;
        if (target.forSearch) {
            elements.recordSearch.classList.add("active");
            elements.search.value = "";
            elements.search.placeholder = "Press a key or mouse button, or tap a modifier (Esc cancels)";
        } else {
            render();
            elements.list.querySelector(".shortcut-chip.recording")?.focus();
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
            elements.search.placeholder = "Search actions or keys";
        }
        recording = null;
        elements.recordSearch?.classList.toggle("active", !!chordFilter);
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
        stopRecording({ keepSwallowingRelease: byMouse });
        if (!chord) {
            render();
            return;
        }
        if (target.forSearch) {
            chordFilter = chord;
            elements.search.value = formatChord(chord);
            elements.recordSearch.classList.add("active");
            render();
        } else {
            addBinding(target.actionId, chord);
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
        const hasModifiers = e.ctrlKey || e.shiftKey || e.altKey || e.metaKey;
        if (e.key === "Escape" && !hasModifiers) {
            finishRecording(null);
            return;
        }
        finishRecording(shortcut.chord(e) || null);
    }

    function onRecordKeyUp(e) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (pendingTap && shortcut.key(e)[0] === pendingTap) finishRecording(pendingTap);
    }

    function onRecordMouseDown(e) {
        const isOnTarget = recording.forSearch ? e.target === elements.recordSearch : !!e.target.closest?.(".shortcut-chip.recording");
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
