/* Per-rule hover controls and scoped cover sieves. */
var HoverRules = (() => {
    const fields = ['link', 'url', 'res', 'img', 'to', 'note'];
    const flags = ['ci', 'dc', 'loop', 'useimg', 'off'];
    const personalFields = ['titleVideo', 'coverVideo', 'coverRules'];
    const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

    const validationMessages = {
        "SIV_COVER_OBJECT": "Paste a sieve object or a JSON object containing named sieves.",
        "SIV_COVER_RULE_OBJECT": "{name}: the sieve must be an object.",
        "SIV_COVER_TEXT": "{name}: {key} must be text.",
        "SIV_COVER_FLAG": "{name}: {key} must be a number or boolean.",
        "SIV_COVER_MATCH": "{name}: a Link or Img matching expression is required.",
        "SIV_COVER_RESULT": "{name}: Res or To is required to extract a cover URL."
    };
    function validationMessage(key, values = {}) {
        const message = (typeof chrome !== "undefined" && chrome.i18n?.getMessage(key)) || validationMessages[key];
        return message.replace(/\{(\w+)\}/g, (_, name) => values[name] ?? "");
    }

    function parseCoverRules(value) {
        if (typeof value === 'string') {
            if (!value.trim()) return [];
            value = JSON.parse(value);
        }
        if (!isObject(value)) throw new Error(validationMessage('SIV_COVER_OBJECT'));
        const entries = typeof value.link === 'string' || typeof value.img === 'string'
            ? [['cover', value]] : Object.entries(value);
        return entries.map(([name, source]) => {
            if (!isObject(source)) throw new Error(validationMessage('SIV_COVER_RULE_OBJECT', {name}));
            const rule = {};
            for (const key of fields) {
                if (source[key] === undefined) continue;
                if (typeof source[key] !== 'string') throw new Error(validationMessage('SIV_COVER_TEXT', {name, key}));
                rule[key] = source[key];
            }
            for (const key of flags) {
                if (source[key] === undefined) continue;
                if (typeof source[key] !== 'number' && typeof source[key] !== 'boolean')
                    throw new Error(validationMessage('SIV_COVER_FLAG', {name, key}));
                rule[key] = source[key];
            }
            if (!rule.link && !rule.img) throw new Error(validationMessage('SIV_COVER_MATCH', {name}));
            if (!rule.res && !rule.to) throw new Error(validationMessage('SIV_COVER_RESULT', {name}));
            for (const key of ['link', 'img']) {
                if (rule[key]) new RegExp(rule[key]);
            }
            return rule;
        });
    }

    function expandRules(sieve) {
        const result = [];
        for (const [name, rule] of Object.entries(sieve)) {
            if (!rule || typeof rule !== 'object') continue;
            if (!rule.off && rule.coverVideo === false && rule.coverRules) {
                try {
                    for (const extra of parseCoverRules(rule.coverRules)) {
                        extra._coverScope = { link: rule.link, img: rule.img, ci: rule.ci };
                        result.push(extra);
                    }
                } catch (error) {
                    console.warn('Invalid cover rules for ' + name, error.message);
                }
            }
            const original = { ...rule };
            // Keep the user's official resolver unmodified. A cover-only
            // fallback follows their supplemental rules, before the original.
            if (!rule.off && rule.coverVideo === false && rule.img?.includes('twimg') &&
                rule.link?.includes('twitter') && rule.to?.includes('img_id/')) {
                result.push({
                    img: rule.img, ci: rule.ci,
                    url: ": 'data:,imagus-x-cover/' + encodeURIComponent((this.node.IMGS_TRG || this.node).IMGS_hoverContext?.primary || $[0])",
                    res: ':\nreturn HoverRules.xCoverAlbum(this.node);',
                    _coverScope: { link: rule.link, img: rule.img, ci: rule.ci }
                });
            }
            delete original.coverRules;
            delete original._coverScope;
            delete original._coverImageOnly;
            result.push(original);
        }
        return result;
    }

    function preserveSettings(current, next) {
        for (const name of Object.keys(current || {})) {
            if (!Object.hasOwn(next, name)) continue;
            for (const key of personalFields) {
                if (Object.hasOwn(current[name], key)) next[name][key] = current[name][key];
            }
        }
        return next;
    }

    const stripProtocol = value => (value || '').replace(/^https?:\/\/(?:www\.)?/, '');
    function xCoverAlbum(node) {
        const hover = node?.IMGS_hoverContext;
        const primary = hover?.primary;
        const imageURL = value => {
            try {
                const u = new URL(value.startsWith('https://') || value.startsWith('http://') ? value : 'https://' + value);
                if (!/^(?:pbs|video-s)\.twimg\.com$/.test(u.hostname) ||
                    !/^\/(?:media|amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb)\//.test(u.pathname)) return null;
                return u;
            } catch { return null; }
        };
        const selected = imageURL(primary || '');
        if (!selected) return null;
        const key = u => u.origin + u.pathname.replace(/:[a-z]+$/, '');
        const urls = [], seen = new Set();
        const add = value => {
            const u = imageURL(value || '');
            if (!u || seen.has(key(u))) return;
            seen.add(key(u));urls.push(u);
        };
        const article = node.closest?.('article');
        for (const el of article?.querySelectorAll('img[src],video[poster]') || []) {
            if (el.closest('article') !== article) continue;
            add(el.localName === 'video' ? el.poster : el.currentSrc || el.src);
        }
        add(primary);
        const idx = urls.findIndex(u => key(u) === key(selected));
        const items = urls.map(u => {
            const small = u.href;
            u.pathname = u.pathname.replace(/:(?:small|medium|large|orig|thumb)$/, '');
            u.searchParams.set('name','orig');
            const orig = u.href;
            u.searchParams.set('name','large');
            return [['#' + orig, u.href, small], ''];
        });
        return { '': items, idx: Math.max(0,idx) };
    }
    function sourceOf(node, win) {
        if (!node || node.nodeType !== 1) return null;
        const tag = node.localName;
        const image = tag === 'img' || tag === 'image' || tag === 'video';
        const src = image ? (node.poster || node.currentSrc || node.src || node.getAttribute('href')) : '';
        const bg = win.getComputedStyle(node).backgroundImage;
        const match = bg && bg.match(/url\(["']?(.*?)["']?\)/);
        return src || match ? { src: src || '', bg: match?.[1] || '' } : null;
    }

    function context(target, x, y, win) {
        if (target?.IMGS_TRG?.IMGS_hoverContext) return target.IMGS_TRG.IMGS_hoverContext;
        const doc = win.document;
        const anchor = target?.closest?.('a[href]');
        const player = target?.closest?.('[data-testid="videoComponent"]');
        const result = { cover: false, link: stripProtocol(anchor?.href || target?.href), images: [], media: {}, primary: '' };
        const add = source => {
            if (!source) return;
            result.cover = true;
            if (!result.primary) result.primary = stripProtocol(source.src || source.bg || '');
            if (source.src && !result.media.imgSRC_o) {
                result.media.imgSRC_o = source.src;
                result.media.imgSRC = stripProtocol(source.src);
            }
            if (source.bg && !result.media.imgBG_o) {
                result.media.imgBG_o = source.bg;
                result.media.imgBG = stripProtocol(source.bg);
            }
            for (const url of [source.src, source.bg]) {
                if (url && !result.images.includes(stripProtocol(url))) result.images.push(stripProtocol(url));
            }
        };
        add(sourceOf(target, win));
        const hasPoint = Number.isFinite(x) && Number.isFinite(y);
        const inside = node => {
            const r = node.getBoundingClientRect();
            return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
        };
        // Inspect only this link's hit area: a sibling thumbnail must not turn a title into a cover.
        if (hasPoint) {
            const hits = (target?.getRootNode?.().elementsFromPoint?.(x, y) || doc.elementsFromPoint?.(x, y) || []).slice(0, 16);
            for (const hit of hits) {
                if (!(hit === target || target?.contains?.(hit) ||
                    (anchor && anchor.contains(hit)) || (player && player.contains(hit)))) continue;
                if (inside(hit)) add(sourceOf(hit, win));
            }
            // Covers hidden by a pointer overlay may be absent from elementsFromPoint.
            for (const hit of anchor?.querySelectorAll('img, video, image') || []) {
                if (inside(hit)) add(sourceOf(hit, win));
            }
            for (const hit of player?.querySelectorAll('img, video[poster]') || []) {
                if (inside(hit)) add(sourceOf(hit, win));
            }
        } else if (target?.querySelectorAll && !target.textContent.trim()) {
            for (const hit of target.querySelectorAll('img, video, image')) add(sourceOf(hit, win));
        }
        return result;
    }

    function allowed(rule, hover) {
        if (rule._coverScope) {
            if (!hover.cover) return false;
            const scope = rule._coverScope;
            try {
                if (scope.link && new RegExp(scope.link, scope.ci & 1 ? 'i' : '').test(hover.link)) return true;
                return !!(scope.img && hover.images.some(url => new RegExp(scope.img, scope.ci & 2 ? 'i' : '').test(url)));
            } catch { return false; }
        }
        if (hover.cover) return rule.coverVideo !== false;
        return rule.titleVideo !== false;
    }
    return { parseCoverRules, expandRules, preserveSettings, context, allowed, xCoverAlbum };
})();
if (typeof module !== 'undefined') module.exports = HoverRules;
