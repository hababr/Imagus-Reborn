"use strict";

(() => {
    const BRIDGE_FLAG = Symbol.for("imagus.mainWorldBridge");
    if (document[BRIDGE_FLAG]) return;
    document[BRIDGE_FLAG] = true;

    const EVENT_NAME = "imagus-get-main-var";
    const REQ_ATTR = "data-imagus-var-req";
    const RES_ATTR = "data-imagus-var-res";

    function resolvePath(path) {
        if (typeof path === "string" && path in window) return window[path];

        const parts = Array.isArray(path) ? path : typeof path === "string" && path ? path.split(".") : null;
        if (!parts?.length) return undefined;

        let cur = window;
        for (const part of parts) {
            if (cur == null) return undefined;
            cur = cur[part];
        }
        return cur;
    }

    function safeStringify(value) {
        const ancestors = [];
        return JSON.stringify(value, function (_key, val) {
            if (typeof val === "bigint") {
                return val.toString();
            }
            if (typeof val !== "object" || val === null) {
                return val;
            }
            while (ancestors.length > 0 && ancestors.at(-1) !== this) {
                ancestors.pop();
            }
            if (ancestors.includes(val)) {
                return undefined;
            }
            ancestors.push(val);
            return val;
        });
    }

    document.addEventListener(EVENT_NAME, () => {
        const root = document.documentElement;
        if (!root) return;

        const rawPath = root.getAttribute(REQ_ATTR);
        root.removeAttribute(REQ_ATTR);
        if (!rawPath) return;

        try {
            const value = resolvePath(JSON.parse(rawPath));
            if (value === undefined) return;
            const serialized = safeStringify(value);
            if (serialized !== undefined) {
                root.setAttribute(RES_ATTR, serialized);
            }
        } catch {
            // Ignore inaccessible getters or unserializable page objects
        }
    });
})();
