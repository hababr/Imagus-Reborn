"use strict";

// Site and element grant matching.  Grants are stored as `{ op, url }`: an operator of length
// two (`!!:` / `~~:`) stores a case-insensitive regular expression, while a single operator
// (`!:` / `~:`) stores a host or URL rule.  Plain rules match whole hostnames (including
// subdomains) and an optional path prefix rather than anywhere inside the URL.
var Grants = (() => {
    function parseUrl(value) {
        try {
            return value instanceof URL ? value : new URL(value);
        } catch {
            return null;
        }
    }

    function parseRule(rule) {
        if (/^[a-z][a-z0-9+.-]*:/i.test(rule)) {
            return { url: parseUrl(rule), explicitProtocol: true };
        }
        return { url: parseUrl("https://" + rule), explicitProtocol: false };
    }

    function opaqueMatches(target, rule) {
        if (target.protocol !== rule.protocol) return false;
        if (rule.href === rule.protocol) return true;
        return target.href === rule.href || target.href.startsWith(rule.href);
    }

    function pathMatches(target, rule) {
        if (rule.search) {
            const targetPath = target.pathname + target.search;
            const rulePath = rule.pathname + rule.search;
            return targetPath === rulePath || targetPath.startsWith(rulePath + "&");
        }
        if (rule.pathname === "/") return true;
        if (rule.pathname.endsWith("/")) return target.pathname.startsWith(rule.pathname);
        return target.pathname === rule.pathname || target.pathname.startsWith(rule.pathname + "/");
    }

    function matches(url, grant) {
        if (!url || !grant) return false;
        const rule = grant.url;
        if (rule === "*") return true;
        if (grant.op?.[1]) {
            try {
                const regex = rule instanceof RegExp ? rule : new RegExp(rule, "i");
                return regex.test(url);
            } catch {
                return false;
            }
        }
        if (typeof rule !== "string" || !rule) return false;

        const target = parseRule(url).url;
        const parsed = parseRule(rule);
        const ruleUrl = parsed.url;
        if (!target || !ruleUrl) return false;
        if (!target.hostname || !ruleUrl.hostname) {
            if (!target.hostname && !ruleUrl.hostname) return opaqueMatches(target, ruleUrl);
            return false;
        }
        if (parsed.explicitProtocol && target.protocol !== ruleUrl.protocol) return false;
        if (target.port !== ruleUrl.port) return false;
        if (target.hostname !== ruleUrl.hostname && !target.hostname.endsWith("." + ruleUrl.hostname)) return false;
        return pathMatches(target, ruleUrl);
    }

    function isBlocked(url, grants) {
        if (!url || !grants?.length) return false;
        let blocked = false;
        for (const grant of grants) {
            if (matches(url, grant)) blocked = grant.op?.[0] === "!";
        }
        return blocked;
    }

    return { matches, isBlocked };
})();
