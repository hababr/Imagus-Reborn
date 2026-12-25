"use strict";

var sieve_sec,
    sieve_container,
    SieveUI = {
        loaded: false,
        lastClicked: null,
        lastXY: [],
        cntr: 0,
        sieve: {},
        regexTestStrings: {},
        init: function () {
            this.loaded = true;
            this.search_f = document.getElementById("sieve_search");
            this.info_container = sieve_sec.querySelector(".container_info");
            this.countRules();
            this.checkUpdate();
            this.search_f.oninput = function () {
                SieveUI.updateFilterUrl(this.value);
            };
            this.search_f.onkeydown = function (e) {
                if ((e.altKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    return;
                }
                clearTimeout(this.timer);
                if (e.keyCode === 27) {
                    this.value = "";
                    SieveUI.search();
                    e.preventDefault();
                    return;
                } else if (e.keyCode === 13) {
                    e.preventDefault();
                    SieveUI.search();
                    var visibles = document.querySelectorAll("#sieve_container > div:not(.hidden)");
                    if (visibles.length === 1) {
                        visibles[0].classList.toggle("opened");
                        if (!visibles[0].querySelector(".action_buttons")) SieveUI.genData(visibles[0]);
                    } else if (visibles.length > 1) {
                        visibles[0].querySelector('[data-action="rule"]')?.click();
                    }
                    return;
                }
                if (e.which >= 33 && e.which <= 40) return;
                this.timer = setTimeout(SieveUI.search, 200);
            };
            document.querySelector(".clear_search").addEventListener("click", function () {
                SieveUI.search_f.value = "";
                SieveUI.search_f.focus();
                SieveUI.search();
            });
            document.addEventListener("keydown", function (e) {
                if (!document.location.hash.startsWith("#sieve")) return;
                if (e.code === "KeyC" && e.ctrlKey && e.shiftKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    const rule = e.target.closest?.(".opened");
                    if (rule) {
                        SieveUI.export(e, [rule], true);
                        SieveUI.flashAction(rule, "copy");
                    }
                    return;
                }
                if (e.code === "KeyE" && e.ctrlKey && e.shiftKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    const rule = e.target.closest?.(".opened");
                    if (rule) {
                        SieveUI.export({}, [rule], false);
                        SieveUI.flashAction(rule, "export");
                    }
                    return;
                }
                if (e.code === "KeyF" && e.ctrlKey && e.shiftKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    const rule = e.target.closest?.(".opened");
                    const editors = rule?.querySelectorAll(".ace_editor");
                    editors?.forEach(pre => SieveUI.formatEditor(pre));
                    if (editors?.length) SieveUI.flashAction(rule, "format");
                    return;
                }
                if (e.altKey && e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    const rule = e.target.closest?.(".opened") ||
                        sieve_container.querySelector(":scope > div.opened");
                    if (rule) {
                        SieveUI.toggleFullscreen(rule);
                        SieveUI.flashAction(rule, "fullscreen");
                    }
                    return;
                }
            }, true);
            document.addEventListener("keydown", function (e) {
                if (!document.location.hash.startsWith("#sieve") || e.target.closest("dialog")) return;
                if (e.key === "Escape" && !e.ctrlKey && !e.metaKey) {
                    const fullscreenRule = sieve_container.querySelector(":scope > div.fullscreen");
                    if (fullscreenRule) {
                        e.preventDefault();
                        SieveUI.toggleFullscreen(fullscreenRule, false);
                        return;
                    }
                }
                if (e.shiftKey || e.altKey) return;
                let t = e.target;
                if (t.nodeName === "SPAN" && (e.key === "Escape" || e.key === "Enter")) {
                    e.preventDefault();
                    const ruleNode = t.closest("#sieve_container > div");
                    let rname = t.textContent.trim();
                    if (
                        e.key === "Escape" &&
                        rname === "" &&
                        !ruleNode.rule &&
                        t.nextElementSibling.textContent &&
                        [].every.call(ruleNode.querySelectorAll('input[type="text"], textarea'), function (el) {
                            return el.value.trim() === "";
                        })
                    ) {
                        SieveUI.clearRuleDirty(ruleNode);
                        ruleNode.parentNode.removeChild(ruleNode);
                        SieveUI.countRules();
                    } else {
                        if (e.key === "Escape") {
                            rname = ruleNode.rule || "";
                        }

                        if (rname) {
                            rname = rname.replace(/\s+/g, " ").substring(0, 50);
                            const currentName = ruleNode.dataset.newRule === "1" ? "" : (ruleNode.rule || "");
                            if (currentName !== rname) {
                                const dupeInDom = [...sieve_container.children].some(
                                    el => el !== ruleNode && el.querySelector('[data-action="rule"]')?.textContent.trim() === rname
                                );
                                if (dupeInDom) {
                                    color_trans(t, "red");
                                    return;
                                }
                                if (ruleNode.rule && !ruleNode.dataset.origRule) {
                                    ruleNode.dataset.origRule = ruleNode.rule;
                                }
                            }
                            t.textContent = ruleNode.rule = rname;
                            t.contentEditable = false;
                            t.className = "";
                            SieveUI.syncRuleDirty(ruleNode);
                            if (e.key === "Enter") {
                                const firstField = ruleNode.querySelector('input[type="text"], .ace_text-input');
                                if (firstField) firstField.focus();
                            }
                        } else if (e.key === "Escape") {
                            t.textContent = "";
                            t.contentEditable = false;
                            t.className = "";
                            SieveUI.syncRuleDirty(ruleNode);
                        }
                    }
                } else if (e.code === "KeyI" && (e.ctrlKey || e.metaKey) || e.key === "Insert" && !(e.ctrlKey || e.metaKey || e.shiftKey)) {
                    e.preventDefault();
                    document.querySelector("[data-action='import-rules']").click();
                } else if (e.code === "KeyE" && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    SieveUI.export();
                } else if (e.code === "Space" && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    SieveUI.disable();
                } else if (e.key === "Delete" && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    SieveUI.remove();
                } else if (t.isContentEditable || t.nodeName === "INPUT" || t.nodeName === "TEXTAREA") {
                    return;
                } else if (e.key === "Escape" && !(e.ctrlKey || e.metaKey)) {
                    sieve_container.querySelectorAll("div.selected").forEach(el => el.classList.remove("selected"));
                } else if (e.key === "Delete" && !(e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    SieveUI.remove();
                }
            });
            window.addEventListener("resize", function () {
                const fullscreenRule = sieve_container.querySelector(":scope > div.fullscreen");
                if (fullscreenRule) SieveUI.fitFullscreenEditors(fullscreenRule);
                else sieve_container.querySelectorAll(".ace_editor.tar_small").forEach(pre => {
                    const editor = pre.env?.editor;
                    if (editor && pre.dataset.isCode !== "true") SieveUI.fitEditor(pre, editor);
                });
            });
            sieve_container.addEventListener("input", function (e) {
                if (e.target.matches('[data-action="rule"]')) {
                    SieveUI.syncRuleDirty(e.target.closest("#sieve_container > div"));
                }
            });
            sieve_container.onmousedown = SieveUI.move;
            sieve_container.onclick = SieveUI.click;
            sieve_container.oncontextmenu = SieveUI.rightClick;
            sieve_sec.querySelector(".action_buttons").onclick = function (e) {
                switch (e.target.dataset.action) {
                    case "new-rule":
                        SieveUI.add();
                        break;
                    case "delete-rules":
                        SieveUI.remove();
                        break;
                    case "toggle-rules":
                        SieveUI.disable();
                        break;
                    case "import-rules":
                        ImprtHandler(_("NAV_SIEVE"), SieveUI.load);
                        break;
                    case "export-rules":
                        SieveUI.export(e);
                        break;
                    case "copy-rules":
                        SieveUI.export(e, null, true);
                        break;
                    case "update-rules":
                        SieveUI.update();
                        break;
                    case "show-details":
                        var t = $("sieve_tips").style;
                        t.display = "none" === t.display ? "block" : "none";
                }
            };
        },
        load: function (local_sieve, options) {
            if (!local_sieve && SieveUI.loaded) return;
            try {
                var ignored_rules, name, rule, sfrag, visible_rules, i;
                sieve_sec = $("sieve_sec");
                sieve_container = $("sieve_container");
                if (local_sieve) ignored_rules = [];
                else local_sieve = cfg.sieve || {};
                if (options && options.clear) sieve_container.textContent = "";
                if (Object.keys(local_sieve).length) {
                    sfrag = document.createDocumentFragment();
                    visible_rules = {};
                    i = sieve_container.childElementCount;
                    while (i--) {
                        rule = sieve_container.children[i];
                        if (rule.rule) visible_rules[rule.rule] = rule;
                    }
                    for (name in local_sieve) {
                        if (visible_rules[name] && options && !options.overwrite) {
                            ignored_rules.push(name);
                            continue;
                        }
                        rule = SieveUI.genEntry(name, local_sieve[name], visible_rules[name]?.classList.contains("opened"));
                        if (visible_rules[name]) {
                            sieve_container.replaceChild(rule, visible_rules[name]);
                        } else sfrag.appendChild(rule);
                        SieveUI.sieve[name] = local_sieve[name];
                        if (SieveUI.loaded && options?.ignoreChanges !== true) {
                            rule.dataset.uid = String(++SieveUI.cntr);
                            input_changes["sieve_rule_" + rule.dataset.uid] = true;
                        }
                    }
                    if (sfrag.childNodes.length)
                        if (sieve_container.firstElementChild) sieve_container.insertBefore(sfrag, sieve_container.firstElementChild);
                        else sieve_container.appendChild(sfrag);
                }
                if (SieveUI.loaded) {
                    SieveUI.countRules();
                    const prepared = SieveUI.prepareRules();
                    if (prepared) SieveUI.sieve = prepared;
                    syncSaveAlert();
                } else SieveUI.sieve = local_sieve;
                if (ignored_rules && ignored_rules.length) console.log(app.name, "Ignored rules:", ignored_rules);
            } catch (ex) {
                console.error(ex);
            }
            if (!SieveUI.loaded) SieveUI.init();
        },
        prepareRules: function (ignore_dupes) {
            var rgxWhitespace = /\s+/g,
                output = {},
                dupes = [],
                rules = sieve_sec.querySelectorAll("#sieve_container > div"),
                some_func = function (el) {
                    return el.env?.editor?.getValue().trim() !== "" || el.value.trim() !== "";
                };
            for (let i = 0; i < rules.length; ++i) {
                const rule = rules[i].querySelector("[data-action='rule']");
                const opt_name = rule.textContent.trim().replace(rgxWhitespace, " ");
                rule.textContent = opt_name;
                const params = rules[i].querySelectorAll("[data-name]");
                let hasMatch = false;
                if (!params.length) {
                    const lookupName = rules[i].dataset.origRule || rules[i].rule;
                    const existing = SieveUI.sieve[lookupName];
                    hasMatch = Boolean(existing && (existing.link || existing.img));
                } else {
                    for (let k = 0; k < params.length; ++k) {
                        const dname = params[k].dataset.name;
                        if (dname === "link" || dname === "img") {
                            const val = params[k].env?.editor?.getValue();
                            if (typeof val === "string" && val.trim() !== "") {
                                hasMatch = true;
                                break;
                            }
                        }
                    }
                }
                if (!ignore_dupes && !opt_name && !hasMatch) {
                    rules[i].classList.remove("hidden");
                    rules[i].classList.add("opened");
                    if (!rules[i].querySelector(".action_buttons")) SieveUI.genData(rules[i]);
                    rules[i].scrollIntoView({ block: "center" });
                    alert(_("SIV_ERR_EMPTYRULE"));
                    rule.contentEditable = true;
                    rule.focus();
                    return null;
                }
                const form = rules[i].querySelector(":scope > [data-form]");
                if (!opt_name && (!form?.textContent.trim() || [].some.call(rules[i].querySelectorAll('input[type="text"], textarea, pre'), some_func))) {
                    alert(_("SIV_ERR_EMPTYNAME"));
                    rule.contentEditable = true;
                    rule.focus();
                    return null;
                }
                if (!ignore_dupes && output[opt_name]) dupes.push(opt_name.replace(/[[\]{}()*+?.\\^$|]/g, "\\$&"));
                output[opt_name] = true;
            }
            if (!ignore_dupes && dupes.length) {
                alert(_("SIV_ERR_DUPENAME"));
                SieveUI.search_f.value = dupes
                    .filter(function (el, idx, s) {
                        return s.indexOf(el, idx + 1) < 0;
                    })
                    .join("|");
                SieveUI.search();
                return null;
            }
            output = {};
            for (let i = 0; i < rules.length; ++i) {
                let opt_name = rules[i].querySelector("[data-action='rule']").textContent;
                if (!opt_name) continue;
                output[opt_name] = {};
                let rule = output[opt_name];
                if (rules[i].classList.contains("disabled")) rule.off = 1;

                const params = rules[i].querySelectorAll("[data-name]");
                if (!params.length) {
                    const lookupName = rules[i].dataset.origRule || rules[i].rule;
                    const existing = SieveUI.sieve[lookupName];
                    const missing = [];
                    if (!existing || !(existing.link || existing.img)) missing.push("Link or Img");
                    if (existing && (!missing.length || ignore_dupes)) {
                        rule = existing;
                        if (rules[i].classList.contains("disabled")) rule.off = 1;
                        else delete rule.off;
                        output[opt_name] = rule;
                        if (rules[i].rule === opt_name) rules[i].rule = opt_name;
                    } else if (!ignore_dupes) {
                        rules[i].classList.remove("hidden");
                        rules[i].classList.add("opened");
                        if (!rules[i].querySelector(".action_buttons")) SieveUI.genData(rules[i]);
                        rules[i].scrollIntoView({ block: "center" });
                        alert(_("SIV_ERR_MISSINGFIELDS"));
                        return null;
                    }
                    continue;
                }

                for (let j = 0; j < params.length; ++j) {
                    let name = params[j].dataset.name;
                    switch (name) {
                        case "useimg":
                            if (params[j].checked) rule[name] = 1;
                            break;
                        case "note":
                            params[j].value = params[j].value.trim();
                            rule[name] = params[j].value.replace(/\r\n?/g, "\n");
                            break;
                        case "link":
                        case "url":
                        case "res":
                        case "img":
                        case "to": {
                            params[j].style.outline = "";
                            let value = params[j].env?.editor?.getValue();
                            if (typeof value === "string" && value !== "") {
                                const normalized = value.replace(/\r\n?/g, "\n");
                                if (!ignore_dupes && !normalized.startsWith(":") && name !== "to") {
                                    try {
                                        new RegExp(normalized);
                                    } catch (err) {
                                        rules[i].classList.remove("hidden");
                                        rules[i].classList.add("opened");
                                        params[j].style.outline = "2px solid #e53935";
                                        params[j].scrollIntoView({ block: "center" });
                                        alert(`Invalid "${name}" in rule "${opt_name}":\n${err.message}`);
                                        params[j].env?.editor?.focus();
                                        return null;
                                    }
                                }
                                rule[name] = normalized;
                            }
                            break;
                        }
                        case "link_dc":
                        case "img_dc":
                        case "link_loop":
                        case "img_loop":
                            opt_name = name.split("_");
                            name = opt_name[1];
                            opt_name = opt_name[0];
                            if (rule[opt_name] && params[j].checked) {
                                opt_name = (rule[name] || 0) | (opt_name === "link" ? 1 : 2);
                                if (opt_name) rule[name] = opt_name;
                            }
                            break;
                    }
                }
                rule.ci = 3; // for backward compatibility
                if (!ignore_dupes) {
                    const missing = [];
                    if (!(rule.link || rule.img)) missing.push("Link or Img");
                    if (missing.length) {
                        rules[i].classList.remove("hidden");
                        rules[i].classList.add("opened");
                        rules[i].scrollIntoView({ block: "center" });
                        alert(_("SIV_ERR_MISSINGFIELDS"));
                        return null;
                    }
                }
            }
            return output;
        },
        countRules: function (msg) {
            const countTotal = sieve_sec.querySelectorAll("#sieve_container > div:not(.hidden)")?.length;
            const countActive = sieve_sec.querySelectorAll("#sieve_container > div:not(.hidden, .disabled)")?.length;
            const cntEl = $("sieve_count");
            cntEl.textContent = `${countTotal} (${countActive})`;
            if (countTotal) {
                this.info_container.style.display = "none";
            } else {
                this.info_container.textContent = _(msg || (this.search_f.value.trim() ? "NOMATCH" : "EMPTY"));
                this.info_container.style.display = "block";
            }
        },
        genData: function (container, data) {
            const header = container.querySelector(":scope > .rule-header");
            if (!header) return;
            if (header.querySelector(":scope > .action_buttons")) return;
            ++this.cntr;
            var vals = container.querySelector(":scope > [data-form]"),
                c = "[" + this.cntr + "]",
                sd = data || this.sieve[container.rule] || {};

            buildNodes(header, [
                {
                    tag: "div", attrs: { class: "action_buttons" },
                    nodes: [
                        { tag: "span", attrs: { title: _("SIV_REN_RULE"), "data-action": "rename" } },
                        { tag: "span", attrs: { title: _("SIV_TOG_RULE"), "data-action": "toggle" } },
                        { tag: "span", attrs: { title: _("SIV_DEL_RULE"), "data-action": "delete" } },
                        { tag: "span", attrs: { title: _("SIV_EXP_RULE") + " [Ctrl+Shift+E]", "data-action": "export" } },
                        { tag: "span", attrs: { title: _("SIV_COPY_RULE") + " [Ctrl+Shift+C]", "data-action": "copy" } },
                        { tag: "span", attrs: { title: _("SIV_FORMAT_JS") + " [Ctrl+Shift+F]", "data-action": "format" } },
                        { tag: "span", attrs: { title: _("SIV_FULL_RULE") + " [Alt+Enter]", "data-action": "fullscreen" } },
                    ]
                }
            ]);

            buildNodes(vals, [
                {
                    tag: "div",
                    attrs: { class: "rule_line" },
                    nodes: [
                        { tag: "label", nodes: ["Link:"] },
                        {
                            tag: "div",
                            attrs: { class: "regex-editor-field" },
                            nodes: [
                                { tag: "pre", attrs: { "data-name": "link", placeholder: "link", class: "tar_small" } },
                            ],
                        },
                        { tag: "input", attrs: { type: "checkbox", id: "link_dc", "data-name": "link_dc" } },
                        { tag: "label", attrs: { class: "checkbox" } },
                        { tag: "input", attrs: { type: "checkbox", id: "link_loop", "data-name": "link_loop" } },
                        { tag: "label", attrs: { class: "checkbox" } },
                    ]
                },
                {
                    tag: "div",
                    attrs: { class: "rule_line" },
                    nodes: [
                        { tag: "label", nodes: ["Url:"] },
                        {
                            tag: "div",
                            attrs: { class: "regex-editor-field" },
                            nodes: [
                                { tag: "pre", attrs: { "data-name": "url", placeholder: "url", class: "tar_small" } },
                            ],
                        },
                    ]
                },
                {
                    tag: "div",
                    attrs: { class: "rule_line" },
                    nodes: [
                        { tag: "label", nodes: ["Res:"] },
                        {
                            tag: "div",
                            attrs: { class: "regex-editor-field" },
                            nodes: [
                                { tag: "pre", attrs: { "data-name": "res", placeholder: "res", class: "tar_code" } },
                            ],
                        },
                    ]
                },
                { tag: "hr" },
                {
                    tag: "div",
                    attrs: { class: "rule_line" },
                    nodes: [
                        { tag: "label", nodes: [""] },
                        {
                            tag: "label",
                            nodes: [
                                { tag: "input", attrs: { type: "checkbox", "data-name": "useimg" } },
                                { tag: "label", attrs: { class: "checkbox" } },
                                " " + _("SIV_USEIMG"),
                            ]
                        }
                    ]
                },
                {
                    tag: "div",
                    attrs: { class: "rule_line" },
                    nodes: [
                        { tag: "label", nodes: ["Img:"] },
                        {
                            tag: "div",
                            attrs: { class: "regex-editor-field" },
                            nodes: [
                                { tag: "pre", attrs: { "data-name": "img", placeholder: "img", class: "tar_small" } },
                            ],
                        },
                        { tag: "input", attrs: { type: "checkbox", id: "img_dc", "data-name": "img_dc" } },
                        { tag: "label", attrs: { class: "checkbox" } },
                        { tag: "input", attrs: { type: "checkbox", id: "img_loop", "data-name": "img_loop" } },
                        { tag: "label", attrs: { class: "checkbox" } },
                    ]
                },
                {
                    tag: "div",
                    attrs: { class: "rule_line" },
                    nodes: [
                        { tag: "label", nodes: ["To:"] },
                        {
                            tag: "div",
                            attrs: { class: "regex-editor-field" },
                            nodes: [
                                { tag: "pre", attrs: { "data-name": "to", placeholder: "to", class: "tar_code" } },
                            ],
                        },
                    ]
                },
                { tag: "hr" },
                {
                    tag: "div",
                    attrs: { class: "rule_line" },
                    nodes: [
                        { tag: "label", nodes: ["Note:"] },
                        { tag: "textarea", attrs: { id: "note" + c, "data-name": "note", placeholder: "note", class: "" } },
                    ]
                }
            ]);
            vals = vals.querySelectorAll("input, textarea, [data-name]");
            for (const el of vals) {
                if (el.id?.includes('_')) {
                    const inp_name = el.id.split("_");
                    el.defChecked = el.checked = !!(sd[inp_name[1]] && sd[inp_name[1]] & (inp_name[0] === "img" ? 2 : 1));
                    el.id += c;
                    el.nextSibling.setAttribute("for", el.id);
                    el.nextSibling.title = _("SIV_" + inp_name[1].toUpperCase());

                } else if (el.nodeName === 'PRE' && el.dataset.name) {
                    let value = sd[el.dataset.name] || "";
                    let small = el.classList.contains("tar_small");
                    let isCode = value.startsWith(":");
                    el.dataset.isCode = isCode ? "true" : "false";
                    let editor = ace.edit(el, {
                        mode: !isCode ? "ace/mode/regex" : "ace/mode/javascript",
                        theme: "ace/theme/chrome",
                        useWorker: false,
                        selectionStyle: "text",
                        wrap: true,
                        cursorStyle: "slim",
                        animatedScroll: true,
                        printMargin: false,
                        showGutter: isCode,
                        highlightActiveLine: !small,
                        // minLines: small ? 1 : 5,
                        // maxLines: small ? 10 : 300,
                        value: value,
                        tabSize: 2,
                        indentedSoftWrap: isCode,
                        enableBasicAutocompletion: true,
                        enableSnippets: true,
                        enableLiveAutocompletion: !small,
                    });
                    editor.session.setOptions({
                        wrap: true,
                        wrapMethod: isCode ? "code" : "text",
                    });
                    editor.renderer.setScrollMargin(4, 4, 0, 0);
                    editor.setKeyboardHandler("ace/keyboard/vscode");

                    const textArea = el.querySelector(":scope > textarea");
                    textArea.defValue = value || "";
                    textArea.dataset.id = el.dataset.name + c;
                    editor.on("change", function () {
                        const rule = el.closest(".opened.fullscreen");
                        if (rule) SieveUI.fitFullscreenEditors(rule);
                        else if (small && !isCode) SieveUI.fitEditor(el, editor);
                        SieveUI.syncRuleDirty(el.closest("#sieve_container > div"));
                    });
                    if (small && !isCode) SieveUI.fitEditor(el, editor);
                    SieveUI.setupResizeHandle(el, editor);
                    if (!isCode) SieveUI.setupRegexTest(el, editor);

                } else if (el.dataset.name) {
                    if (el.type === "checkbox") {
                        el.defChecked = el.checked = !!sd[el.dataset.name];
                    } else if (sd[el.dataset.name]) {
                        el.defValue = el.value = sd[el.dataset.name] || "";
                    }
                }
            }
        },
        genEntry: function (name, data, open) {
            var container = document.createElement("div");
            if (data?.off) container.classList.add("disabled");
            if (open) container.classList.add("opened");
            container.rule = name;
            buildNodes(container, [
                {
                    tag: "div", attrs: { class: "rule-header" },
                    nodes: [{ tag: "span", attrs: { "data-action": "rule" } }],
                },
                { tag: "div", attrs: { "data-form": "1" } },
            ]);
            if (name) container.querySelector(":scope > .rule-header > span").textContent = name;
            if (open) this.genData(container, data);
            return container;
        },
        clearRuleDirty: function (ruleNode) {
            if (!ruleNode?.dataset?.uid) return;
            delete input_changes["sieve_rule_" + ruleNode.dataset.uid];
            syncSaveAlert();
        },
        syncRuleDirty: function (ruleNode) {
            if (!ruleNode) return;
            if (!ruleNode.dataset.uid) ruleNode.dataset.uid = String(++this.cntr);
            const key = "sieve_rule_" + ruleNode.dataset.uid;
            const nameEl = ruleNode.querySelector('[data-action="rule"]');
            const name = (nameEl?.textContent || "").trim();
            const isNew = ruleNode.dataset.newRule === "1";
            const savedName = isNew ? "" : (ruleNode.dataset.origRule || ruleNode.rule || "");
            let cfgSieve = cfg?.sieve;
            if (typeof cfgSieve === "string") {
                try { cfgSieve = JSON.parse(cfgSieve); } catch (_) { cfgSieve = null; }
            }
            const savedRule = savedName ? (cfgSieve?.[savedName] || this.sieve?.[savedName] || null) : null;

            let fieldsDirty = false;
            const params = ruleNode.querySelectorAll("[data-name]");
            if (params.length) {
                const flagMasks = { ci: 1, dc: 2, loop: 4 };
                for (const el of params) {
                    const dname = el.dataset.name;
                    if (el.type === "checkbox") {
                        let expected = false;
                        if (savedRule) {
                            if (dname === "useimg") {
                                expected = !!savedRule.useimg;
                            } else if (dname.includes("_")) {
                                const [prefix, flag] = dname.split("_");
                                const bit = flagMasks[flag] || 0;
                                expected = !!(savedRule[flag] && (savedRule[flag] & bit) && (prefix === "link" ? savedRule.link : savedRule.img));
                            }
                        }
                        if (!!el.checked !== expected) {
                            fieldsDirty = true;
                            break;
                        }
                    } else {
                        const rawVal = el.env?.editor ? el.env.editor.getValue() : (el.value || "");
                        const savedVal = savedRule?.[dname] || "";
                        if (rawVal.replace(/\r\n?/g, "\n").trim() !== String(savedVal).replace(/\r\n?/g, "\n").trim()) {
                            fieldsDirty = true;
                            break;
                        }
                    }
                }
            }

            const disabledChanged = isNew
                ? ruleNode.classList.contains("disabled")
                : (!!savedRule && ruleNode.classList.contains("disabled") !== !!savedRule.off);

            const isDirty = isNew
                ? Boolean(name || fieldsDirty || disabledChanged)
                : (name !== savedName || fieldsDirty || disabledChanged);

            if (isDirty) input_changes[key] = true;
            else delete input_changes[key];
            syncSaveAlert();
        },
        add: function () {
            const entry = this.genEntry();
            entry.dataset.newRule = "1";
            entry.dataset.uid = String(++this.cntr);
            sieve_container.insertBefore(entry, sieve_container.firstElementChild);
            var rd = sieve_container.firstElementChild,
            rd_fc = rd.querySelector("[data-action='rule']");
            rd_fc.click();
            rd.querySelector('[data-action="rename"]').click();
            this.countRules();
        },
        select: function (type, i, until) {
            var cl;
            i = i || 0;
            until = until || sieve_container.childElementCount;
            for (; i < until; ++i) {
                cl = sieve_container.children[i].classList;
                if (!cl.contains("hidden")) cl[type]("selected");
            }
        },
        click: function (e) {
            e.stopPropagation();
            const target = e.target;
            const action = target.dataset?.action;
            if (!action || e.button !== 0) return;

            if (action === "rule") {
                const ruleNode = e.target.closest("#sieve_container > div");
                if (e.shiftKey && SieveUI.lastClicked !== null) {
                    let child = ruleNode;
                    let currentIndex = 0;
                    while ((child = child.previousElementSibling)) currentIndex++;
                    SieveUI.select(
                        sieve_container.children[SieveUI.lastClicked].classList.contains("selected") ? "add" : "remove",
                        Math.min(SieveUI.lastClicked, currentIndex),
                        Math.max(SieveUI.lastClicked, currentIndex) + 1
                    );
                } else if (e.ctrlKey || e.metaKey) {
                    SieveUI.lastClicked = 0;
                    let child = ruleNode;
                    while ((child = child.previousElementSibling)) SieveUI.lastClicked++;
                    ruleNode.classList.toggle("selected");
                    e.preventDefault();
                } else if (!e.target.isContentEditable &&
                    (!e.clientX || Math.abs(SieveUI.lastXY[0] - e.clientX) < 4) &&
                    (!e.clientY || Math.abs(SieveUI.lastXY[1] - e.clientY) < 4)
                ) {
                    ruleNode.classList.toggle("opened");
                    ruleNode.classList.remove("fullscreen");
                    document.documentElement.classList.remove("sieve-fullscreen");
                    if (!ruleNode.querySelector(".action_buttons")) SieveUI.genData(ruleNode);
                }

            } else if (action === "delete") {
                SieveUI.remove([target.closest(".opened")]);

            } else if (action === "toggle") {
                SieveUI.disable([target.closest(".opened")]);

            } else if (action === "export") {
                SieveUI.export(e, [target.closest(".opened")]);

            } else if (action === "copy") {
                SieveUI.export(e, [target.closest(".opened")], true);

            } else if (action === "rename") {
                SieveUI.renameRule(target.closest(".opened"));

            } else if (action === "format") {
                target.closest(".opened")?.querySelectorAll(".ace_editor").forEach(pre => SieveUI.formatEditor(pre));

            } else if (action === "fullscreen") {
                SieveUI.toggleFullscreen(target.closest(".opened"));
            }
        },
        toggleFullscreen: function (ruleNode, expanded) {
            if (!ruleNode) return;
            const isExpanded = typeof expanded === "boolean" ? expanded : !ruleNode.classList.contains("fullscreen");
            ruleNode.classList.toggle("fullscreen", isExpanded);
            document.documentElement.classList.toggle("sieve-fullscreen", isExpanded);

            const button = ruleNode.querySelector('[data-action="fullscreen"]');

            let saveButton = ruleNode.querySelector('[data-action="save-rule"]');
            if (isExpanded) {
                if (!saveButton) {
                    const original = $("save_button");
                    saveButton = original.cloneNode(true);
                    saveButton.dataset.action = "save-rule";
                    saveButton.id = "";
                    const syncSaveState = () => {
                        saveButton.classList.toggle("alert", original.classList.contains("alert"));
                        saveButton.style.color = original.style.color;
                    };
                    syncSaveState();
                    saveButton.saveStateObserver = new MutationObserver(syncSaveState);
                    saveButton.saveStateObserver.observe(original, {
                        attributes: true,
                        attributeFilter: ["class", "style"]
                    });
                    saveButton.addEventListener("click", function (e) {
                        e.preventDefault();
                        e.stopPropagation();
                        original.click();
                    });
                    ruleNode.querySelector(".action_buttons").appendChild(saveButton);
                }
            } else if (saveButton) {
                saveButton.saveStateObserver?.disconnect();
                saveButton.remove();
            }

            ruleNode.querySelectorAll(".ace_editor").forEach(pre => {
                const editor = pre.env?.editor;
                if (!editor) return;
                if (!isExpanded && pre.classList.contains("tar_small") && pre.dataset.isCode !== "true") {
                    this.fitEditor(pre, editor);
                } else if (!isExpanded) {
                    pre.style.height = "";
                    editor.resize();
                }
            });
            if (isExpanded) this.fitFullscreenEditors(ruleNode);
        },
        fitFullscreenEditors: function (ruleNode) {
            if (!ruleNode?.classList.contains("fullscreen")) return;
            ruleNode.querySelectorAll(".ace_editor").forEach(pre => {
                const editor = pre.env?.editor;
                if (!editor) return;
                this.fitEditor(pre, editor, Math.floor(window.innerHeight * 0.5));
            });
        },
        setupResizeHandle: function (pre, editor) {
            let handle = pre.querySelector(":scope > .resize-handle");
            if (!handle) {
                handle = document.createElement("span");
                handle.className = "resize-handle";
                pre.appendChild(handle);
            }
            handle.onpointerdown = function (e) {
                e.preventDefault();
                e.stopPropagation();
                const startY = e.clientY;
                const startHeight = pre.getBoundingClientRect().height;
                const maximum = pre.closest(".fullscreen") ?
                    Math.floor(window.innerHeight * 0.5) :
                    window.innerHeight;
                const minimum = pre.classList.contains("tar_code") ? 110 : 25;

                const move = function (moveEvent) {
                    const height = Math.min(maximum, Math.max(minimum, startHeight + moveEvent.clientY - startY));
                    pre.style.height = `${height}px`;
                    editor.resize();
                };
                const stop = function () {
                    document.removeEventListener("pointermove", move);
                    document.removeEventListener("pointerup", stop);
                };
                document.addEventListener("pointermove", move);
                document.addEventListener("pointerup", stop);
            };
        },
        setupRegexTest: function (pre, editor) {
            let button = pre.parentElement?.querySelector(":scope > .regex-test-button");
            if (!button) {
                buildNodes(pre.parentElement, [{
                    tag: "button",
                    attrs: {
                        type: "button",
                        class: "regex-test-button",
                        title: _("SIV_TEST_REGEX"),
                        "aria-label": _("SIV_TEST_REGEX"),
                    },
                    text: ".*",
                }]);
                button = pre.parentElement.querySelector(":scope > .regex-test-button");
            }
            button.onclick = function (e) {
                e.preventDefault();
                e.stopPropagation();
                SieveUI.openRegexTest(pre, editor);
            };
        },
        openRegexTest: function (pre, editor) {
            buildNodes(document.body, [{
                tag: "dialog",
                attrs: { class: "regex-test-dialog" },
                nodes: [
                    {
                        tag: "div",
                        attrs: { class: "regex-test-header" },
                        nodes: [
                            { tag: "h3", text: _("SIV_TEST_REGEX") },
                            {
                                tag: "div",
                                attrs: { class: "regex-test-buttons" },
                                nodes: [
                                    { tag: "button", attrs: { type: "button", class: "regex-test-apply" }, text: _("SIV_APPLY") },
                                    { tag: "button", attrs: { type: "button", class: "regex-test-cancel" }, text: _("SIV_CANCEL") },
                                ],
                            },
                        ],
                    },
                    {
                        tag: "label",
                        nodes: [
                            _("SIV_REGEX"),
                            { tag: "pre", attrs: { class: "regex-test-pattern" } },
                        ],
                    },
                    {
                        tag: "label",
                        nodes: [
                            _("SIV_TEST_STRING"),
                            { tag: "textarea", attrs: { class: "regex-test-input" } },
                        ],
                    },
                    { tag: "div", attrs: { class: "regex-test-results", "aria-live": "polite" } },
                ],
            }]);

            const dialog = document.body.lastElementChild;
            const regexField = dialog.querySelector(".regex-test-pattern");
            const testField = dialog.querySelector(".regex-test-input");
            const results = dialog.querySelector(".regex-test-results");
            const applyButton = dialog.querySelector(".regex-test-apply");
            const closeButton = dialog.querySelector(".regex-test-cancel");

            const fieldName = pre.dataset.name;
            const testKey = `${pre.closest(".opened")?.rule || ""}|${fieldName}`;
            const caseInsensitive = true;
            testField.value = SieveUI.regexTestStrings[testKey] || "";

            const regexEditor = ace.edit(regexField, {
                mode: "ace/mode/regex",
                theme: "ace/theme/chrome",
                useWorker: false,
                selectionStyle: "text",
                wrap: true,
                cursorStyle: "slim",
                printMargin: false,
                showGutter: false,
                highlightActiveLine: true,
                value: editor.getValue(),
                tabSize: 2,
                enableBasicAutocompletion: true,
                enableLiveAutocompletion: true,
            });
            regexEditor.session.setOptions({
                wrap: true,
                wrapMethod: "text",
            });
            regexEditor.setKeyboardHandler("ace/keyboard/vscode");

            if (typeof dialog.showModal === "function") dialog.showModal();
            else dialog.setAttribute("open", "");

            const closeDialog = function () {
                SieveUI.regexTestStrings[testKey] = testField.value;
                regexEditor.destroy();
                if (typeof dialog.close === "function") dialog.close();
                else dialog.removeAttribute("open");
                dialog.remove();
            };

            const runTest = function () {
                results.textContent = "";
                const pattern = regexEditor.getValue();
                const testStrings = testField.value.split(/\r\n|\r|\n/);

                let regex;
                try {
                    regex = new RegExp(pattern, caseInsensitive ? "gi" : "g");
                } catch (error) {
                    buildNodes(results, [{
                        tag: "div",
                        attrs: { class: "regex-test-error" },
                        text: _("SIV_INVALID_REGEX") + ": " + error.message,
                    }]);
                    return;
                }

                testStrings.forEach(function (testString, index) {
                    regex.lastIndex = 0;
                    const matches = [];
                    let match;
                    let count = 0;
                    while ((match = regex.exec(testString)) && count < 100) {
                        matches.push(match);
                        ++count;
                        if (match[0] === "") regex.lastIndex++;
                    }

                    buildNodes(results, [{
                        tag: "div",
                        attrs: { class: "regex-test-row" },
                        nodes: [
                            {
                                tag: "div",
                                attrs: { class: "regex-test-sample" },
                                text: `${index + 1}: ${testString}`,
                            },
                            {
                                tag: "div",
                                attrs: {
                                    class: "regex-test-status" +
                                        (matches.length ? " matched" : " no-match"),
                                },
                            },
                        ],
                    }]);

                    const row = results.lastElementChild;
                    const status = row.querySelector(".regex-test-status");
                    if (!matches.length) {
                        status.textContent = _("SIV_NO_MATCH");
                    } else {
                        status.textContent = _("SIV_MATCH") + ` (${matches.length})`;
                        const matchNodes = [];
                        matches.forEach(function (item) {
                            let matchText = item[0] ?
                                `${_("SIV_MATCHED_TEXT")}: ${item[0]}` :
                                _("SIV_MATCHED_EMPTY");
                            if (item.length > 1) {
                                matchText += "\n" +
                                    item.slice(1).map(function (group, groupIndex) {
                                        return `${_("SIV_GROUP")} ${groupIndex + 1}: ${group === undefined ? _("SIV_UNDEFINED") : group}`;
                                    }).join("\n");
                            }
                            matchNodes.push({
                                tag: "div",
                                attrs: { class: "regex-test-match" },
                                text: matchText,
                            });
                        });
                        buildNodes(status, matchNodes);
                    }
                });
            };

            testField.addEventListener("input", runTest);
            regexEditor.on("change", runTest);
            const applyRegex = function () {
                const value = regexEditor.getValue();
                editor.setValue(value, -1);
                editor.resize();

                const textArea = pre.querySelector(":scope > textarea");
                if (textArea) {
                    textArea.value = value;
                    onValueChange({
                        target: textArea,
                        stopPropagation: function () {},
                    });
                }

                closeDialog();
            };
            applyButton.addEventListener("click", applyRegex);
            closeButton.addEventListener("click", function () {
                closeDialog();
            });
            dialog.addEventListener("close", function () {
                dialog.remove();
            });
            dialog.addEventListener("cancel", function (event) {
                event.preventDefault();
                closeDialog();
            });
            dialog.addEventListener("keydown", function (event) {
                if (event.ctrlKey && event.key === "Enter") {
                    event.preventDefault();
                    event.stopPropagation();
                    applyRegex();
                }
            }, true);
            let backdropPressed = false;
            dialog.addEventListener("pointerdown", function (event) {
                const rect = dialog.getBoundingClientRect();
                backdropPressed =
                    event.clientX < rect.left ||
                    event.clientX > rect.right ||
                    event.clientY < rect.top ||
                    event.clientY > rect.bottom;
            });
            dialog.addEventListener("pointerup", function (event) {
                if (!backdropPressed) return;
                const rect = dialog.getBoundingClientRect();
                const outside =
                    event.clientX < rect.left ||
                    event.clientX > rect.right ||
                    event.clientY < rect.top ||
                    event.clientY > rect.bottom;
                if (outside) closeDialog();
                backdropPressed = false;
            });

            regexEditor.resize();
            regexEditor.focus();
            runTest();
        },
        fitEditor: function (pre, editor, maximum) {
            if (!pre || !editor) return;
            editor.resize();
            const lineHeight = editor.renderer.lineHeight || 16;
            const screenLines = editor.session.getScreenLength();
            const minimum = pre.classList.contains("tar_code") ? 110 : 25;
            const needed = Math.ceil(screenLines * lineHeight + 12);
            const height = maximum ?
                Math.min(maximum, Math.max(minimum, needed)) :
                Math.max(minimum, needed);
            pre.style.height = `${height}px`;
            editor.resize();
        },
        move: function (e) {
            e.stopPropagation();
            SieveUI.lastXY = [e.clientX, e.clientY];
            var div = e.target.closest("#sieve_container > div"),
                list;
            if (e.target.isContentEditable || !e.target.matches("[data-action='rule']") ||
                div.classList.contains("opened") || e.button !== 0
            ) {
                return;
            }
            if (div.classList.contains("selected")) {
                div = sieve_container.querySelector(".selected");
            }
            const placeholder = document.createElement("div");
            placeholder.className = "move-target";
            e.preventDefault();

            document.onmousemove = function (e) {
                if (Math.abs(SieveUI.lastXY[0] - e.clientX) < 4 &&
                    Math.abs(SieveUI.lastXY[1] - e.clientY) < 4
                ) {
                    return;
                }
                div.style.cssText = `left: ${e.clientX + 15}px; top: ${e.clientY + 15}px`;
                if (e.target === placeholder) return;
                const target = e.target.closest("#sieve_container > div:not(.opened)") || div;
                if (target) {
                    sieve_container.insertBefore(
                        placeholder,
                        target.previousElementSibling === placeholder ? target.nextElementSibling : target
                    );
                }
                if (div.classList.contains("move")) return;
                sieve_container.classList.add("moving");
                div.classList.add("move");
                list = sieve_container.querySelectorAll((div.classList.contains("selected") ? ".selected, " : "") + ".move");
                for (let i = 0; i < list.length; ++i) if (div !== list[i]) {
                    list[i].classList.add("move_multi");
                    list[i].classList.remove("opened");
                }
            };

            document.onmouseup = function (e) {
                let target = e.target.closest("#sieve_container > div:not(.opened)");
                if (div.classList.contains("move") && target) {
                    var dcfr = document.createDocumentFragment();
                    for (let i = 0; i < list.length; ++i) {
                        sieve_container.removeChild(list[i]);
                        dcfr.appendChild(list[i]);
                    }
                    sieve_container.insertBefore(dcfr, target.nextElementSibling);
                    input_changes["sieve_order"] = true;
                    syncSaveAlert();
                }
                sieve_container.classList.remove("moving");
                placeholder.remove();
                div.classList.remove("move");
                div.style.top = div.style.left = null;
                list = sieve_container.querySelectorAll(".move_multi");
                for (let i = 0; i < list.length; ++i) list[i].classList.remove("move_multi");
                document.onmouseup = document.onmousemove = null;
            };
        },
        export: function (e, rules, copy) {
            if (!sieve_container.childElementCount) return;
            var selected = rules || sieve_container.querySelectorAll("div.selected"),
                sieve = SieveUI.prepareRules(true),
                exp = {};

            if (!selected?.length) {
                selected = sieve_container.querySelectorAll(":scope > div:not(.hidden)");
            }

            if (!sieve) return;
            if (selected.length) {
                for (let i = 0; i < selected.length; ++i) {
                    exp[selected[i].rule] = sieve[selected[i].rule];
                }
            } else {
                exp = sieve;
            }
            exp = JSON.stringify(exp, null, 2);
            const name = !selected.length ? `sieve` : selected.length === 1 ? `${selected[0].rule}` : `rules`;
            if (exp !== "{}") {
                if (copy) {
                    navigator.clipboard.writeText(exp)
                    .catch(err => {
                        console.error("Failed to copy to clipboard:", err);
                        alert("Failed to copy to clipboard.");
                    });
                } else {
                    download(exp, `Imagus_${name}.json`, e?.ctrlKey || e?.metaKey);
                }
            }
        },
        disable: function (rules) {
            let list = rules || sieve_container.querySelectorAll("div.selected");
            if (!list?.length) {
                list = sieve_container.querySelectorAll(":scope > div:not(.hidden)");
            }
            for (let i = 0; i < list.length; ++i) {
                list[i].classList.toggle("disabled");
                list[i].classList.remove("selected");
                SieveUI.syncRuleDirty(list[i]);
            }
        },
        remove: function (rules) {
            var list = rules || sieve_container.querySelectorAll("div.selected");
            if (!list?.length) {
                list = sieve_container.querySelectorAll(":scope > div:not(.hidden)");
                if (list.length === sieve_container.children.length) {
                    // no search and no selected rules - all will be removed
                    list = [];
                }
            }
            let names = [...list].map(d => d.querySelector('[data-action="rule"]').textContent).join(", ") || _("ALLRULES");
            if (!confirm(_("DELITEMS") + "\n\n" + names)) return;

            let removedSavedRule = false;
            if (list?.length) {
                for (let i = 0; i < list.length; ++i) {
                    if (list[i].dataset.newRule !== "1" && list[i].rule) removedSavedRule = true;
                    SieveUI.clearRuleDirty(list[i]);
                    sieve_container.removeChild(list[i]);
                }
            } else {
                removedSavedRule = Object.keys(SieveUI.sieve).length > 0;
                for (const key of Object.keys(input_changes)) {
                    if (key.startsWith("sieve_rule_")) delete input_changes[key];
                }
                sieve_container.textContent = "";
            }
            if (removedSavedRule) input_changes["sieve_remove"] = true;
            syncSaveAlert();
            this.countRules();
        },
        rightClick: function (e) {
            e.stopPropagation();
            let target = e.target;
            let action = target.dataset?.action;

            if (action === "rule") {
                e.preventDefault();
                document.getSelection().removeAllRanges();
                const ruleNode = target.closest("#sieve_container > div");
                if (e.shiftKey) {
                    SieveUI.disable([ruleNode]);
                } else if (e.ctrlKey || e.metaKey) {
                    SieveUI.remove([ruleNode]);
                } else if (e.altKey) {
                    SieveUI.export(e, [ruleNode]);
                } else {
                    SieveUI.renameRule(ruleNode);
                }
            }
        },
        renameRule: function (ruleNode) {
            let span = ruleNode.querySelector("[data-action='rule']");
            span.textContent = span.textContent.trim();
            span.contentEditable = !span.isContentEditable;
            span.className = span.isContentEditable ? "focus" : "";
            if (span.isContentEditable) {
                span.focus();
                let sel = window.getSelection();
                sel.selectAllChildren(span);
                sel.collapseToEnd();
            }
        },
        formatEditor: function (pre) {
            const editor = pre?.env?.editor;
            if (!editor) return;
            const value = editor.getValue() || "";
            if (!value.startsWith(":")) return;

            const cur = editor.selection.getCursor();
            editor.setValue(
                // options: https://beautifier.io
                js_beautify(value, {
                    "indent_size": "2",
                    "keep_array_indentation": true,
                    "space_before_conditional": true,
                    "brace_style": "none,preserve-inline",
                }),
                -1
            );
            editor.gotoLine(cur.row + 1, cur.column);
        },
        flashAction: function (ruleNode, action) {
            const button = ruleNode?.querySelector(`.action_buttons [data-action="${action}"]`);
            if (!button) return;
            button.classList.remove("action-flash");
            void button.offsetWidth;
            button.classList.add("action-flash");
            button.addEventListener("animationend", () => button.classList.remove("action-flash"), { once: true });
        },

        openSiteRule: function (domain, expand) {
            if (!domain) return;
            this.search_f.value = domain;
            this.search();
            const visibleRules = sieve_container.querySelectorAll("#sieve_container > div:not(.hidden)");
            if (visibleRules.length !== 1) return;

            const rule = visibleRules[0];
            if (!rule.classList.contains("opened")) {
                rule.classList.add("opened");
                if (!rule.querySelector(".action_buttons")) this.genData(rule);
            }
            if (expand) this.toggleFullscreen(rule, true);
        },

        updateFilterUrl: function (filter) {
            const hashParts = location.hash.slice(1).split("?");
            if (hashParts[0] !== "sieve") return;
            const params = new URLSearchParams(hashParts[1] || "");
            if (filter.trim()) params.set("filter", filter);
            else params.delete("filter");
            const query = params.toString();
            const hash = `sieve${query ? `?${query}` : ""}`;
            history.replaceState(null, "", `${location.pathname}${location.search}#${hash}`);
        },

        search: function () {
            try {
                let str = SieveUI.search_f.value;
                SieveUI.updateFilterUrl(str);
                const invert = str.startsWith("!");
                str = invert ? str.slice(1) : str;
                const what = RegExp(str.trim() || ".", "i");

                const list = sieve_container.children;
                let i = list.length;

                const isOneSpaceAdded = str.endsWith(" ");
                const isTwoSpaceAdded = str.endsWith("  ");
                while (i--) {
                    let name = list[i].querySelector("[data-action='rule']")?.textContent;
                    if (name) {
                        const rule = SieveUI.sieve[list[i].dataset.origRule || list[i].rule || name] || cfg.sieve[name] || {};
                        let matched =
                            isTwoSpaceAdded ?
                                what.test([name, rule.to, rule.url, rule.img, rule.link, rule.res, rule.note]
                                    .filter(Boolean).join(" ").replace(/\n/g, " ")) :
                            isOneSpaceAdded ?
                                what.test(`${name} ${rule.note}`.replace(/\n/g, " ")) :
                                what.test(name);
                        if (invert) matched = !matched;
                        list[i].classList[matched ? "remove" : "add"]("hidden");
                    }
                }
                if (/^\d+$/.test(str)) {
                    sieve_container.querySelectorAll(":scope > div:not(.disabled)")?.[parseInt(str, 10)]?.classList.remove("hidden");
                }
                SieveUI.countRules();
                document.querySelector(".clear_search").style.visibility = str ? "visible" : "hidden";
                SieveUI.search_f.style.color = "";
            } catch (error) {
                console.error(error);
                SieveUI.search_f.style.color = "red";
            }
        },

        update: async function (local) {
            if ($("save_button").classList.contains("alert")) {
                alert(_("SAVE_ALERT"));
                return;
            }

            if (local || !cfg.sieve || !Object.keys(cfg.sieve).length || confirm(_("SIV_UPDALERT"))) {
                sieve_container.textContent = "";
                SieveUI.countRules("LOADING");
                let res = await Port.send({ cmd: "update_sieve", local: !!local });
                if (res?.updated_sieve) {
                    SieveUI.load(res.updated_sieve, { ignoreChanges: true });
                } else if (res?.error) {
                    alert(res.error);
                    if (confirm(_("SIV_LOCALALERT"))) {
                        SieveUI.update(true);
                        return;
                    }
                }
                await readCfg();
                await SieveUI.checkUpdate();
            }
        },

        checkUpdate: async function () {
            // assume that Sieve updates from GitHub repo
            const [, user, repo] = /https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)/i.exec(cfg.sieveRepository) || [];
            if (!user || !repo) return;
            const conf = await chrome.storage.local.get({ sieveUpdateLast: 0 });
            const lastCheck = new Date(Number(conf.sieveUpdateLast));

            // get date of last commit
            const res = await fetch(`https://api.github.com/repos/${user}/${repo}/commits?per_page=1`);
            if (!res.ok) return;
            const data = await res.json();
            const commitDate = new Date(data[0]?.commit?.committer?.date);

            const updBtn = sieve_sec.querySelector("[data-action='update-rules']");
            updBtn.title = updBtn.title.split("\n")[0];
            if (commitDate > lastCheck) {
                updBtn.style.outline = "#ffaaaa solid 2px";
                updBtn.style.filter = "none";
                updBtn.title += "\nSieve update is available";
            } else {
                updBtn.style.outline = "";
                updBtn.title += "\nSieve is up to date";
            }
        }
    };
