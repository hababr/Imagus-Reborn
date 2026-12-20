"use strict";

var input_changes = {};
var $ = function (id) {
    return document.getElementById(id);
};

const _ = function (msg) {
    try {
        return chrome.i18n.getMessage(msg) || msg;
    } catch (err) {
        return msg;
    }
};

let insertHTML = function (element, html) {
    var allowedTags =
            /^([apbiusq]|d(iv|el)|em|h[1-6]|i(mg|ns)|s((pan|mall)|u[bp])|[bh]r|pre|code|blockquote|[ou]l|li|d[ltd]|t([rhd]|able|head|body|foot)|svg|symbol|line|path)$/i,
        allowedAttrs = /^(data-|stroke-|(class|style|xmlns|viewBox|i?d|fill|line(cap|join)|transform|[xy][12])$)/i,
        tempBody = document.implementation.createHTMLDocument("").body;
    var cleanNode = function (node) {
        var childCount = node.childElementCount;
        var children = node.children || node.childNodes;
        while (childCount--) {
            var child = children[childCount];
            if (child.nodeType !== Node.TEXT_NODE) {
                if (allowedTags.test(child.nodeName)) {
                    var attrCount = child.attributes.length;
                    while (attrCount--) {
                        var attrName = child.attributes[attrCount].name;
                        if (!allowedAttrs.test(attrName)) {
                            child.removeAttribute(attrName);
                        }
                    }
                    if (child.childElementCount) {
                        cleanNode(child);
                    }
                } else {
                    child.parentNode.removeChild(child);
                }
            }
        }
    };
    insertHTML = function (element, html) {
        if (element && typeof html === "string") {
            if (html.indexOf("<") !== -1) {
                tempBody.innerHTML = html;
                cleanNode(tempBody);
                var doc = element.ownerDocument;
                var fragment = doc.createDocumentFragment();
                while (tempBody.firstChild) {
                    var node = tempBody.firstChild;
                    node = doc.adoptNode(node);
                    fragment.appendChild(node);
                }
                element.appendChild(fragment);
            } else {
                element.insertAdjacentText("beforeend", html);
            }
        }
    };
    insertHTML(element, html);
};

var processLNG = function (nodes) {
    var els, l, args, attrs, attrnode, string;
    var i = nodes.length;
    while (i--) {
        if (nodes[i].lng_loaded) continue;
        els = nodes[i].querySelectorAll("[data-lng]");
        l = els.length;
        while (l--) {
            string = _(els[l].dataset["lng"]);
            attrs = els[l].dataset["lngattr"];
            if (attrs) {
                if (/^(title|placeholder)$/.test(attrs)) els[l][attrs] = string;
                els[l].removeAttribute("data-lngattr");
            } else insertHTML(els[l], string);
            els[l].removeAttribute("data-lng");
            if (els[l].dataset["lngargs"] === void 0) continue;
            args = els[l].dataset["lngargs"].split(" ");
            args.idx = args.length;
            while (args.idx--) {
                args[args.idx] = args[args.idx].split(":");
                args[args.idx][0] = "data-" + args[args.idx][0];
                attrnode = els[l].querySelector("[" + args[args.idx][0] + "]");
                if (!attrnode) continue;
                attrs = args[args.idx][1].split(",");
                attrs.idx = attrs.length;
                while (attrs.idx--) {
                    if (!/^(href|style|target)$/i.test(attrs[attrs.idx])) continue;
                    attrnode.setAttribute(attrs[attrs.idx], els[l].getAttribute(args[args.idx][0] + "-" + attrs[attrs.idx]));
                }
            }
            els[l].removeAttribute("data-lngargs");
        }
        nodes[i].lng_loaded = true;
    }
};

var color_trans = function (node, color, time) {
    clearTimeout(node.col_trans_timer);
    if (color === null) {
        node.style.color = "";
        delete node.col_trans_timer;
        return;
    }
    node.style.color = color;
    node.col_trans_timer = setTimeout(function () {
        color_trans(node, null);
    }, time || 2e3);
};

var ImprtHandler = function (caption, data_handler, hide_opts) {
    var x,
        importer = $("importer"),
        textArea = importer.querySelector("textarea");
    if (importer.data_handler !== data_handler) {
        importer.data_handler = data_handler;
        textArea.value = "";
        importer.firstElementChild.textContent = caption + " - " + _("IMPR_IMPORT");
        x = importer.querySelectorAll(".op_buttons div > div > input[id]");
        hide_opts = hide_opts || {};
        x[0].parentNode.style.display = hide_opts.clear ? "none" : "";
        x[1].parentNode.style.display = hide_opts.overwrite ? "none" : "";
        x[0].checked = x[1].checked = false;
    }
    var imprt_file = $("imprt_file");
    if (imprt_file.onchange) {
        importer.visible(true);
        return;
    }
    x[0].nextInput = x[1];
    x[0].onchange = function () {
        this.nextInput.disabled = this.checked;
        if (this.checked) this.nextInput.checked = false;
        this.nextInput.parentNode.lastElementChild.style.color = this.checked ? "silver" : "";
    };
    importer.visible = function (show) {
        importer.style.display = show === true ? "block" : "none";
        if (show) {
            textArea.focus();
        }
    };
    importer.querySelector("b").onclick = importer.visible;
    importer.ondata = function (data, button) {
        var options = this.querySelectorAll('input[type="checkbox"]');
        options = { clear: options[0].checked, overwrite: options[1].checked };
        if (importer.data_handler(data, options) === false) color_trans(button, "red");
        else {
            importer.visible(false);
            input_changes["import_data"] = true;
            syncSaveAlert();
        }
    };
    importer.readfile = function (file) {
        if (file.size > 5242880) color_trans(imprt_file.parentNode, "red");
        else {
            var reader = new FileReader();
            reader.onerror = function () {
                color_trans(imprt_file.parentNode, "red");
            };
            reader.onload = function (e) {
                try {
                    e = JSON.parse(e.target.result);
                } catch (ex) {
                    alert(_("INVALIDFORMAT"));
                    return;
                }
                importer.ondata(e, imprt_file.parentNode);
            };
            reader.readAsText(file);
        }
    };
    imprt_file.onchange = function () {
        importer.readfile(this.files[0]);
    };
    imprt_file.ondragover = function (e) {
        e.preventDefault();
    };
    imprt_file.ondragenter = function (e) {
        e.preventDefault();
        if ([].slice.call(e.dataTransfer.types, 0).indexOf("Files") > -1) this.parentNode.style.boxShadow = "0 2px 4px green";
    };
    imprt_file.ondragleave = function () {
        this.parentNode.style.boxShadow = "";
    };
    imprt_file.ondrop = function (e) {
        this.parentNode.style.boxShadow = "";
        if (e.dataTransfer.files.length) importer.readfile(e.dataTransfer.files[0]);
        e.preventDefault();
    };
    $("imprt_clear").onclick = function () {
        textArea.value = "";
        textArea.focus();
    };
    $("imprt_text").onclick = async function () {
        var btn = this;
        var val = textArea.value.trim();
        if (!val) {
            textArea.focus();
            return;
        }
        try {
            if (/^https?:\/\/.+/i.test(val)) {
                textArea.disabled = true;
                val = val.replace(/(https:\/\/pastebin\.com\/)([a-zA-Z0-9]+)$/i, "$1raw/$2");
                let resp = await fetch(val);
                if (!resp.ok) {
                    throw new Error(`HTTP error! ${resp.status} ${resp.statusText}`);
                }
                textArea.value = await resp.text();
                textArea.disabled = false;
                textArea.setSelectionRange(0, 0);
                textArea.focus();
                return;
            } else {
                val = JSON.parse(val);
            }
        } catch (ex) {
            alert(ex.message || _("INVALIDFORMAT"));
            color_trans(btn, "red");
            textArea.disabled = false;
            return;
        }
        importer.ondata(val, btn);
    };
    document.addEventListener("mousedown", function (e) {
        if (!e.target.closest("#importer, [data-action]")) importer.visible(false);
    });
    document.addEventListener("keydown", function (e) {
        if (e.key === "Escape") {
            importer.visible(false);
        }
    });
    textArea.onkeydown = function (e) {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            $("imprt_text").click();
        } else if (e.code === "KeyR" && e.altKey) {
            e.preventDefault();
            $("impr_chk_overwrite").checked = !$("impr_chk_overwrite").checked;
        } else if (e.code === "KeyC" && e.altKey) {
            e.preventDefault();
            $("impr_chk_clear").checked = !$("impr_chk_clear").checked;
        }
    };
    importer.visible(true);
};

var fill_output = function (e) {
    e = e.target || e;
    var op = e.previousElementSibling;
    op.textContent = op.dataset["as_percent"] ? parseInt(e.value * 100, 10) : e.value;
};

var color_text_input = function (e) {
    e = e.type === "input" ? this : e;
    var v = /^#([\da-f]{3}){1,2}$/i.test(e.value) ? e.value : "#ffffff";
    e.previousElementSibling.value = v.length === 4 ? "#" + v[1] + v[1] + v[2] + v[2] + v[3] + v[3] : v;
};

var color_change = function () {
    this.nextElementSibling.value = this.value;
    onValueChange({ target: this.nextElementSibling });
};

var setDefault = function (query) {
    if (!query) return;
    [].forEach.call(typeof query === "string" ? document.querySelectorAll(query) : [query], function (el) {
        if (el.type === "checkbox") el.checked = el.defaultChecked;
        else if (/^SELECT/i.test(el.type))
            for (var i = el.length; i--; ) {
                if (el[i].hasAttribute("selected")) {
                    el.selectedIndex = i;
                    break;
                }
            }
        else {
            el.value = el.defaultValue;
            if (el.type === "range") fill_output(el);
        }
    });
};

var load = function () {
    var fields = document.querySelectorAll("input[name*=_], select[name*=_], textarea[name*=_]"),
        i = fields.length,
        m,
        fld,
        fld_type,
        pref,
        prefs = {};
    while (i--) {
        fld = fields[i];
        if (fld.disabled || fld.readOnly) continue;
        pref = fld.name.split("_");
        if (!prefs[pref[0]])
            try {
                prefs[pref[0]] = JSON.parse(cfg[pref[0]] || "{}");
            } catch (ex) {
                prefs[pref[0]] = cfg[pref[0]];
            }
        if (pref[0] === "tls" && pref[1] === "sendToHosts") {
            if (Array.isArray(prefs.tls[pref[1]])) {
                const shosts = [];
                for (const tls of prefs.tls[pref[1]]) {
                    shosts.push(tls.join("|"));
                }
                fld.rows = shosts.length || 1;
                fld.value = fld.defValue = shosts.join("\n");
            }

        } else if (pref[0] === "grants" || pref[0] === "grantUrls") {
            const shosts = (prefs[pref[0]] || []).map(grant => {
                return grant.op === ";" ?
                    ";" + grant.txt :
                    grant.op + (grant.rules || grant.opts || "") + ":" + grant.url;
            });
            fld.value = fld.defValue = shosts.join("\n");

        } else if (prefs[pref[0]] && prefs[pref[0]][pref[1]] !== void 0) {
            fld_type = fld.getAttribute("type") || "text";
            if (fld.type !== fld_type) fld_type = fld.type;
            if (fld_type === "checkbox") fld.checked = fld.defChecked = !!prefs[pref[0]][pref[1]];
            else {
                fld.value = fld.defValue = prefs[pref[0]][pref[1]];
                if (fld_type === "range") {
                    m = fld.previousElementSibling;
                    if (m && m.nodeName === "OUTPUT") fill_output(fld);
                    m = m.previousElementSibling;
                    if (m && m.getAttribute("type") === "color") m.style.opacity = fld.value;
                    fld.addEventListener("input", fill_output, false);
                    fld.addEventListener("wheel", function (e) {
                        if (e.deltaY < 0) {
                            e.target.valueAsNumber += 1;
                        } else {
                            e.target.valueAsNumber -= 1;
                        }
                        e.target.dispatchEvent(new Event('input', { bubbles: true }));
                        fill_output(e);
                        e.preventDefault();
                        e.stopPropagation();
                    });

                } else if (fld_type === "text" && fld.previousElementSibling && fld.previousElementSibling.getAttribute("type") === "color") {
                    fld.addEventListener("input", color_text_input, false);
                    color_text_input(fld);
                    fld.previousElementSibling.addEventListener("change", color_change, false);
                }
            }
        }
    }
};

var save = async function () {
    var i, fld, fldType, host, shidx, shosts, pref;
    var fields = document.querySelectorAll("input[name*=_], select[name*=_], textarea[name*=_]");
    var prefs = {};
    var rgxNewLine = /[\r\n]+/;
    var rgxGrant = /^(?:(;.+)|([!~]{1,2}):(.+))/;
    if (SieveUI.loaded) {
        const preparedSieve = SieveUI.prepareRules();
        if (!preparedSieve) return false;
        prefs.sieve = JSON.stringify(preparedSieve);
    }
    for (i = 0; i < fields.length; ++i) {
        fld = fields[i];
        if (fld.readOnly) continue;
        pref = fld.name.split("_");
        if (!prefs[pref[0]]) prefs[pref[0]] = {};
        if (pref[0] === "tls" && pref[1] === "sendToHosts") {
            shosts = fld.value.trim().split(rgxNewLine);
            prefs.tls[pref[1]] = [];
            for (shidx = 0; shidx < shosts.length; ++shidx) {
                host = shosts[shidx].split("|");
                if (host.length === 2) prefs.tls[pref[1]].push(host);
            }
        } else if (pref[0] === "grants" || pref[0] === "grantUrls") {
            let parsed = prefs[pref[0]] = [];
            if (fld.value === "") continue;
            var grant;
            var grnts = fld.value.trim().split(rgxNewLine);
            if (!grnts.length) continue;
            for (shidx = 0; shidx < grnts.length; ++shidx) {
                if ((grant = rgxGrant.exec(grnts[shidx].trim()))) {
                    if (grant[1]) {
                        grant[1] = grant[1].trim();
                        host = { op: ";", txt: grant[1].substr(1) };
                    } else host = { op: grant[2], url: grant[3].trim() };
                    parsed.push(host);
                }
            }
            fld.value = parsed
                .map(function (el) {
                    return el.op === ";" ?
                        ";" + el.txt :
                        el.op + (el.rules || el.opts || "") + ":" + el.url;
                })
                .join("\n");
        } else if (prefs[pref[0]]) {
            fldType = fld.getAttribute("type");
            if (fldType === "checkbox") prefs[pref[0]][pref[1]] = fld.checked;
            else if (fldType === "range" || fldType === "number" || fld.classList.contains("number")) {
                prefs[pref[0]][pref[1]] = fld.min ? Math.max(fld.min, Math.min(fld.max, parseFloat(fld.value))) : parseFloat(fld.value);
                if (typeof prefs[pref[0]][pref[1]] !== "number") prefs[pref[0]][pref[1]] = parseFloat(fld.defaultValue);
                fld.value = prefs[pref[0]][pref[1]];
            } else prefs[pref[0]][pref[1]] = fld.value;
        }
    }
    prefs.keybindings = ShortcutEditor.getOverrides();

    await chrome.runtime.sendMessage({ cmd: "savePrefs", prefs: prefs });
    await readCfg();
    if (SieveUI.loaded && prefs.sieve) {
        SieveUI.sieve = JSON.parse(prefs.sieve);
        document.querySelectorAll("#sieve_container > div").forEach(ruleNode => {
            const nameEl = ruleNode.querySelector(':scope > [data-action="rule"]');
            const currentName = (nameEl?.textContent || "").trim();
            if (currentName) ruleNode.rule = currentName;
            delete ruleNode.dataset.newRule;
            delete ruleNode.dataset.origRule;
        });
    }
    ShortcutEditor.load(cfg.keybindings);
    applyCustomCssOptions();
    updateSavedValues();
    if ($("options_search").value.trim()) optionsPageSearch();
    return true;
};

var download = function (data, filename, exportAsText) {
    var a = document.createElement("a");
    if (exportAsText || a.download === void 0 || !URL.createObjectURL) {
        chrome.runtime.sendMessage({ cmd: "open", url: "data:text/plain;charset=utf-8," + encodeURIComponent(data) });
        return;
    }
    var blobUrl = URL.createObjectURL(new Blob([data], { type: "text/plain" }));
    a.href = blobUrl;
    a.download = (filename || "").replace(/\s/g, "_");
    a.dispatchEvent(new MouseEvent("click"));
    setTimeout(function () {
        URL.revokeObjectURL(blobUrl);
    }, 1000);
};

var prefs = function (data, options, ev) {
    // LEGACY-KEYS: `keys` is still exported, so older versions can import the file
    var pref_keys = ["hz", "keybindings", "keys", "tls", "grants", "grantUrls"];
    if (typeof data === "object") {
        if (JSON.stringify(data) === "{}") return false;
        if ((options || {}).clear) chrome.runtime.sendMessage({ cmd: "cfg_del", keys: Object.keys(data) });
        chrome.runtime.sendMessage({ cmd: "savePrefs", prefs: data });
        location.reload(true);
        return;
    }
    data = {};
    for (const key of pref_keys) if (key in cfg) data[key] = cfg[key];
    download(JSON.stringify(data, null, 2), app.name + "-conf.json", ev.ctrlKey);
};

function hasUnsavedChanges() {
    return Object.keys(input_changes).length > 0;
}

function syncSaveAlert() {
    $("save_button").classList.toggle("alert", hasUnsavedChanges());
}

function getFieldValue(el) {
    if (el.classList.contains("ace_text-input")) {
        return el.parentElement?.env?.editor?.getValue() ?? "";
    }
    return el.value;
}

function onValueChange(e) {
    if (e.stopPropagation) e.stopPropagation();
    const t = e.target;
    if (!t || t.id === "sieve_search" || t.id === "options_search") return;
    if (t.closest?.("#shortcut_editor")) return;
    if (t.closest?.("#sieve_container > div")) {
        SieveUI.syncRuleDirty(t.closest("#sieve_container > div"));
        return;
    }

    const id = t.id || t.name || t.dataset.id;
    if (!id) return;

    if (t.type === "checkbox") {
        const baseline = t.defChecked !== undefined ? t.defChecked : false;
        if (baseline !== t.checked) input_changes[id] = true;
        else delete input_changes[id];
    } else {
        const value = getFieldValue(t);
        const baseline = t.defValue !== undefined ? String(t.defValue) : "";
        if (value !== undefined && String(value) !== baseline) input_changes[id] = true;
        else delete input_changes[id];
    }
    if (!Object.keys(input_changes).some(k => k !== "form_reset")) {
        delete input_changes["form_reset"];
    }
    syncSaveAlert();
}

function applyCustomCssOptions() {
    const css = cfg?.hz?.customCssOptions || "";
    if (css) {
        localStorage.setItem("customCssOptions", css);
    } else {
        localStorage.removeItem("customCssOptions");
    }

    var styleEl = document.getElementById("customCssOptions_style");
    if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.id = "customCssOptions_style";
        document.documentElement.appendChild(styleEl);
    }
    styleEl.textContent = css;
}

function updateSavedValues() {
    input_changes = {};
    const elements = document.querySelectorAll("input, textarea, select");
    for (const el of elements) {
        if (el.matches('input[type="checkbox"]')) {
            el.defChecked = !!el.checked;
        } else {
            el.defValue = getFieldValue(el);
        }
    }
    if (typeof SieveUI !== "undefined" && SieveUI.loaded) {
        document.querySelectorAll("#sieve_container > div").forEach(ruleNode => {
            delete ruleNode.dataset.newRule;
        });
    }
    syncSaveAlert();
}

function optionsPageSearch() {
    var input = $("options_search");
    if (!input) return;
    var str = input.value;
    if (!str.trim()) {
        clearOptionsSearch();
        return;
    }
    try {
        var regex = new RegExp(str.trim() || ".", "i");
        input.style.color = "";
        $("clear_options_search").style.visibility = "visible";
        $("settings_sec").style.display = $("tools_sec").style.display = $("grants_sec").style.display = "";
        $("sieve_sec").style.display = $("info_sec").style.display = "none";
        $("nav_menu").querySelectorAll("a.active").forEach(a => a.classList.remove("active"));

        var rows = document.querySelectorAll("#settings_sec .prow, #tools_sec .prow, #grants_sec .prow, .sub_shortcuts li, .shortcut-row");
        for (var i = 0; i < rows.length; i++) {
            var row = rows[i];
            var text = (row.textContent || "") + " " +
                [...row.querySelectorAll("input, textarea, select")].map(inp =>
                    [
                        inp.placeholder,
                        inp.title,
                        inp.type !== "checkbox" && inp.type !== "radio" && inp.value || ''
                    ].filter(Boolean).join(" ")
                ).join(" ");
            var matched = regex.test(text);
            row.classList[matched ? "remove" : "add"]("hidden");
        }
        document.querySelectorAll(".shortcut-group").forEach(group => group.classList.toggle("hidden", !group.querySelector(".shortcut-row:not(.hidden)")));
    } catch (e) {
        input.style.color = "red";
    }
}

function clearOptionsSearch() {
    var input = $("options_search");
    $("clear_options_search").style.visibility = "hidden";
    if (!input) return;

    var hiddenRows =
        document.querySelectorAll("#settings_sec .prow.hidden, #tools_sec .prow.hidden, #grants_sec .prow.hidden, .sub_shortcuts li.hidden, .shortcut-row.hidden, .shortcut-group.hidden");
    var wasSearching = !!input.value || !!hiddenRows.length;
    input.value = "";
    input.style.color = "";
    clearTimeout(input.timer);

    if (!wasSearching) return;

    hiddenRows.forEach(row => row.classList.remove("hidden"));
    var hash = (location.hash.slice(1) || "settings").split("?")[0].split("/")[0];

    ["settings", "tools", "sieve", "grants", "info"]
        .forEach(sec => $(sec + "_sec").style.display = sec === hash ? "" : "none");

    $("nav_menu").querySelectorAll("a").forEach(a => a.classList.remove("active"));
    $("nav_menu").querySelector("a[href='#" + hash + "']").classList.add("active");
}

window.onhashchange = function () {
    clearOptionsSearch();
    var section,
        args = [],
        menu = $("nav_menu"),
        old = (menu && menu.active && menu.active.hash.slice(1)) || "settings",
        hashLocation = location.hash.slice(1) || "settings",
        hashParts = hashLocation.split("?"),
        hashParams = new URLSearchParams(hashParts[1] || ""),
        hash = hashParts[0];
    if (hash.indexOf("/") > -1) {
        args = hash.split("/");
        hash = args.shift();
    }
    section = $(hash + "_sec") || $("settings_sec");
    if (!section.lng_loaded)
        if (hash === "sieve") {
            chrome.runtime.sendMessage({ cmd: "cfg_get", keys: ["sieve"] })
            .then(d => {
                d = d.data || d;
                cfg.sieve = d.cfg.sieve;
                SieveUI.load();
                $("sieve_search").focus();
                const filter = hashParams.get("filter");
                if (filter) SieveUI.openSiteRule(filter, hashParams.get("expand") === "1");
            });
        } else if (hash === "grants")
            section.querySelector(".action_buttons").onclick = function (e) {
                if (e.target.dataset.action === "show-details") {
                    $("grants_help").style.display = $("grants_help").style.display === "block" ? "none" : "block";
                }
            };
        else if (hash === "info") {
            /* section.querySelector(".action_buttons").onclick = function (e) {
                switch (e.target.dataset.action) {
                    case "prefs-import":
                        ImprtHandler(_("SC_PREFS"), prefs, { overwrite: 1 });
                        break;
                    case "prefs-export":
                        prefs(0, 0, e);
                        break;
                }
            }; */
            if (args[0]) $(args[0] === "0" ? "app_installed" : "app_updated").style.display = "block";
            // section.querySelector("h3:not([data-lng])").textContent = " v" + app.version;
            chrome.runtime.sendMessage({ cmd: "getLocaleList" })
            .then(response => {
                var alpha2,
                    td2,
                    locales = [];
                var lng_map = function (el, idx) {
                    el.name = (el.name || el.fullname || "") + (el.fullname && el.name ? " (" + el.fullname + ")" : "") || el.email || el.web;
                    if (idx) td2.nodes.push(", ");
                    td2.nodes.push(el.email || el.web ? { tag: "a", attrs: { href: el.email ? "mailto:" + el.email : el.web }, text: el.name } : el.name);
                };
                var locales_json = JSON.parse(response);
                for (alpha2 in locales_json) {
                    if (alpha2 === "_") continue;
                    td2 = { tag: "td" };
                    locales.push({
                        tag: "tr",
                        nodes: [
                            {
                                tag: "td",
                                attrs: locales_json[alpha2]["%"] ? { title: locales_json[alpha2]["%"] + "%" } : null,
                                text: alpha2 + ", " + locales_json[alpha2].name,
                            },
                            td2,
                        ],
                    });
                    if (locales_json[alpha2].translators) {
                        td2.nodes = [];
                        locales_json[alpha2].translators.forEach(lng_map);
                    } else td2.text = "anonymous";
                }
                buildNodes($("locales_table"), locales);
            });
        }
    if (old !== hash && (old = $(old + "_sec"))) old.style.display = "none";
    if (section) {
        section.style.display = "";
    }
    if (menu.active) menu.active.classList.remove("active");
    if ((menu.active = menu.querySelector('a[href="#' + hash + '"]'))) menu.active.classList.add("active");
    if ($(hash + "_sec")) {
        chrome.storage.local.set({ active_options_page: hash });
    }
};

window.addEventListener(
    "load",
    async function () {
        let manifest = chrome.runtime.getManifest();
        app.name = manifest.name;
        app.version = manifest.version;

        document.title = `:: ${app.name} ::`;
        var tmp = $("app_version");
        tmp.textContent = app.name + " v" + app.version;

        var menu = $("nav_menu");
        processLNG(document.querySelectorAll('body'));
        if ((tmp = document.querySelectorAll('input[type="color"] + output + input[type="range"], textarea[name="tls_sendToHosts"]'))) {
            var range_onchange = function () {
                this.parentNode.firstElementChild.style.opacity = this.value;
            };
            [].forEach.call(tmp, function (el) {
                if (el.nodeName === "TEXTAREA")
                    el.oninput = function () {
                        this.rows = Math.min((this.value.match(/(?:\n|\r\n?)/g) || []).length + 1, 10);
                    };
                else el.onchange = range_onchange;
            });
        }
        menu.onclick = function (e) {
            if (e.target.hash) {
                e.preventDefault();
                clearOptionsSearch();
                location.hash = e.target.hash;
            }
        };

        $("options_search").onkeydown = function (e) {
            if (e.code === 'Escape') {
                if (this.value) {
                    clearOptionsSearch();
                } else {
                    this.blur();
                }
            } else if (e.code === 'Enter') {
                clearTimeout(this.timer);
                optionsPageSearch();
            }
        };
        $("options_search").oninput = function () {
            clearTimeout(this.timer);
            $("clear_options_search").style.visibility = this.value ? "visible" : "hidden";
            if (!this.value.trim()) {
                clearOptionsSearch();
            } else {
                this.timer = setTimeout(optionsPageSearch, 200);
            }
        };
        $("clear_options_search").addEventListener("click", function () {
            clearOptionsSearch();
            $("options_search").focus();
        });

        document.forms[0].addEventListener(
            "contextmenu",
            function (e) {
                e.stopPropagation();
                var t = e.target;
                if (t.classList.contains("checkbox")) t = t.previousElementSibling;
                if (!t.name || t.name.indexOf("_") === -1) return;
                if (e.ctrlKey) {
                    e.preventDefault();
                    setDefault(t);
                    onValueChange({ target: t });
                } else if (e.shiftKey && t.name.indexOf("_") > -1) {
                    e.preventDefault();
                    t = t.name.split("_");
                    e = {};
                    t[2] = JSON.parse(cfg[t[0]]);
                    if (t[1]) {
                        e[t[0]] = {};
                        e[t[0]][t[1]] = t[2][t[1]];
                    } else e[t[0]] = t[2];
                    alert(JSON.stringify(e));
                }
            },
            false
        );
        document.forms[0].addEventListener("input", onValueChange);
        document.forms[0].addEventListener("change", onValueChange);
        var reset_button = $("reset_button");
        reset_button.reset = function () {
            delete reset_button.pending;
            reset_button.style.color = "#000";
        };
        reset_button.addEventListener(
            "click",
            function (e) {
                if (reset_button.pending) {
                    if (e.ctrlKey) {
                        e.preventDefault();
                        e = ["", "input,", "select,", "textarea"];
                        setDefault(e.join((location.hash || "#settings") + "_sec "));
                        e = "lime";
                    } else e = "green";
                    clearTimeout(reset_button.pending);
                    reset_button.pending = setTimeout(reset_button.reset, 2e3);
                    reset_button.style.color = e;
                    reset_button.nextElementSibling.style.color = "#e03c00";
                    input_changes["form_reset"] = true;
                    syncSaveAlert();
                    setTimeout(function () {
                        [].forEach.call(document.querySelectorAll('output + input[type="range"]') || [], fill_output);
                    }, 15);
                    return;
                }
                reset_button.style.color = "orange";
                reset_button.pending = setTimeout(reset_button.reset, 2e3);
                e.preventDefault();
            },
            false
        );
        $("save_button").addEventListener(
            "click",
            async function (e) {
                e.preventDefault();
                if ((await save()) === false) return;
                color_trans(this, "green");
                e.target.classList.remove("alert");
                chrome.runtime.sendMessage({ cmd: "deinit_tabs" });
            },
            false
        );
        var menu_button = $("menu_button");
        var menu_dropdown = $("menu_dropdown");
        menu_button.addEventListener("click", function (e) {
            e.stopPropagation();
            menu_dropdown.classList.toggle("open");
        });
        document.addEventListener("click", function (e) {
            if (!e.target.closest("#menu_wrap")) {
                menu_dropdown.classList.remove("open");
            }
        });
        menu_dropdown.addEventListener("click", async function (e) {
            var btn = e.target.closest("button[data-action]");
            if (!btn) return;
            var action = btn.dataset.action;
            menu_dropdown.classList.remove("open");
            switch (action) {
                case "prefs-import":
                    ImprtHandler(_("SC_PREFS"), prefs, { overwrite: 1 });
                    break;
                case "prefs-export":
                    prefs(0, 0, e);
                    break;
                case "prefs-reset":
                    if (!window.confirm(_("RESET_CONFIRM"))) {
                        return;
                    }
                    await chrome.storage.local.clear();
                    await chrome.storage.local.set({ open_settings: true })
                    chrome.runtime.reload();
                    break;
            }
        });

        document.querySelectorAll(".expand").forEach(el => el.addEventListener("click", e => e.target.classList.add("expanded")));
        [].forEach.call(document.body.querySelectorAll(".action_buttons") || [], function (el) {
            el.onmousedown = function (e) {
                e.preventDefault();
            };
        });

        await readCfg();
        load();
        ShortcutEditor.init($("shortcut_editor"));
        ShortcutEditor.load(cfg.keybindings);
        updateSavedValues();
        $("hz_singleArrowTimeJumpInAlbum").addEventListener("change", ShortcutEditor.render);
        document.querySelector('[name="hz_actTrigger"]').addEventListener("change", ShortcutEditor.render);
        applyCustomCssOptions();

        const { active_options_page } = await chrome.storage.local.get("active_options_page");
        if (!location.hash.slice(1) && active_options_page && $(active_options_page + "_sec")) {
            location.hash = active_options_page;
        }

        window.onhashchange();
        /* var advanced_prefs = $("tls_advanced");
        advanced_prefs.onchange = function () {
            document.body.classList[this.checked ? "add" : "remove"]("advanced");
        };
        advanced_prefs.onchange(); */
        document.body.style.display = "";

        /* $('hz_hoverCss').addEventListener('blur', () => $('hz_hoverCss_style').textContent = '');
        $('hz_hoverCss').addEventListener('focus', updateHoverStyle);
        $('hz_hoverCss').addEventListener('keyup', updateHoverStyle);
        function updateHoverStyle() {
            $('hz_hoverCss_style').textContent =
                `.hz_hoverCss:after {
                    content: "";
                    z-index: 2147483646;
                    position: absolute;
                    pointer-events: none;
                    box-sizing: content-box;
                    border-radius: 2px;
                    width: 100%;
                    height: 100%;
                    top: 0;
                    left: 0;
                    padding: 0;
                    margin: 0;
                    ${this.value}
                }`;
        }; */

        $("allow_scripts_message").addEventListener("click", function (event) {
            event.preventDefault();
            switch (this.dataset.type) {
                case "scripts":
                    chrome.tabs.create({ url: "chrome://extensions/?id=" + chrome.runtime.id + "#:~:text=Allow%20user%20scripts" });
                    break;
                case "firefox":
                    chrome.permissions.request({ permissions: ["userScripts"] });
                    break;
                case "devmode":
                default:
                    chrome.tabs.create({ url: "chrome://extensions/#:~:text=Developer%20mode" });
                    break;
            }
        });

        setTimeout(checkUserScripts, 500);
    },
    false
);

document.addEventListener("keydown", function (e) {
    if (e.code === "KeyS" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        $("save_button").click();
    }
}, true);

window.addEventListener("beforeunload", function (e) {
    if (hasUnsavedChanges()) {
        e.preventDefault();
        e.returnValue = "";
    }
});

async function checkUserScripts() {
    try {
        const scripts = await chrome.userScripts.getScripts();
        if (scripts?.length > 0) {
            const msg = $("allow_scripts_message");
            msg.innerHTML = _("APP_READY").replace('"Imagus"', app.name);
            msg.style.backgroundColor = "#dcfad7";
            return;
        } else {
            chrome.runtime.sendMessage({ cmd: "loadScripts" });
            showErrorMsg();
        }
    } catch(error) {
        showErrorMsg(error);
    }

    setTimeout(checkUserScripts, 2000);
}

function showErrorMsg(error) {
    const msg = $("allow_scripts_message");
    if (platform === "firefox") {
        msg.dataset.type = "firefox";
        msg.innerHTML = _("ALLOW_USER_SCRIPTS_FF");
    } else if (error?.message?.includes("API is only available for users in developer mode")) {
        msg.dataset.type = "devmode";
        msg.innerHTML = _("ALLOW_DEV_MODE");
    } else {
        msg.dataset.type = "scripts";
        msg.innerHTML = _("ALLOW_USER_SCRIPTS");
    }
    msg.style.display = "block";
}
