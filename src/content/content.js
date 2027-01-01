"use strict";
(function (win, doc) {
    if (!doc || doc instanceof win.HTMLDocument === false) return;
    var imgDoc = doc.images && doc.images.length === 1 && doc.images[0];
    if (imgDoc && imgDoc.parentNode === doc.body && imgDoc.src === win.location.href) return;

    // handle direct video links
    if (doc.body?.children?.length < 5 && doc.body?.children[0]?.localName === 'video' && doc.body.children[0].currentSrc === win.location.href) {
        // get time position from hash in case the video is opened from Imagus
        const time = /imagus_time=(\d+)/.exec(win.location.hash);
        if (time) {
            const video = doc.body.children[0];
            video.currentTime = parseInt(time[1], 10);
        }
        return;
    }

    function serializeEvent(e) {
        return {
            type: e.type,
            isTrusted: e.isTrusted,
            timeStamp: e.timeStamp,
            key: e.key,
            keyCode: e.keyCode,
            code: e.code,
            charCode: e.charCode,
            which: e.which,
            ctrlKey: e.ctrlKey,
            shiftKey: e.shiftKey,
            altKey: e.altKey,
            metaKey: e.metaKey,
            repeat: e.repeat,
            clientX: e.clientX,
            clientY: e.clientY,
            pageX: e.pageX,
            pageY: e.pageY,
            screenX: e.screenX,
            screenY: e.screenY,
            offsetX: e.offsetX,
            offsetY: e.offsetY,
            button: e.button,
            buttons: e.buttons,
            x: e.x,
            y: e.y
        };
    }

    function isInIframe() {
        try {
            return window.self !== window.top;
        } catch (e) {
            // Accessing window.top threw a SecurityError, which means
            // the script is inside a cross-origin iframe.
            return true;
        }
    }

    async function transformToAsync(code) {
        const m = /\bXMLHttpRequest\b[\s\S]+\.open\(.+,.+,/.exec(code);
        if (!cfg.hz.asyncRules || !m) return code;

        const result = await chrome.runtime.sendMessage({ cmd: "transform_to_async", code });
        if (result?.error) {
            throw new Error(result.error);
        }

        return result.code;
    }

    const _ = function (msg) {
        return cfg?.messages?.[msg] || msg;
    };

    const isDisabled = function () {
        return !!cfg && cfg.hz.deactivate === 1;
    };

    const enableUntilPageReload = function () {
        if (!cfg || cfg.hz.deactivate !== 2 || !PVI.TRG)
            return false;
        cfg.hz.deactivate = 1;
        PVI.freeze = false;
        return true;
    };

    const RESIZE_MODE = {
        FIT:      "fit",
        ORIG:     "orig",
        FITW:     "fitw",
        FITH:     "fith",
        FITBOTH:  "fitboth",
        ZOOMLOCK: "zoomlock",
    };

    function savePointerPos(e) {
        PVI.x = e.clientX;
        PVI.y = e.clientY;

        if (e.screenX !== undefined && e.screenY !== undefined) {
            PVI.x0 = e.screenX - e.clientX;
            PVI.y0 = e.screenY - e.clientY;
        }
    }

    // the pending frame that moves the hover mark along with a scroll, and where the pointer was
    // when the page began moving under it
    let hoverMarkFrame = null;
    let hoverMarkScrollPointer = null;

    // when the user last moved the pointer, clicked, turned the wheel, pressed a key, or resized the
    // window while a pop-up was open, and the timer that marks them idle once the video controls'
    // hiding time passes without another
    let lastUserActivityTime = 0;
    let userIdleTimer = null;

    // the pending frame that places the floating album index
    let floatingAlbumIndexFrame = null;

    // Smooth scroll support (trackpad / smooth-scroll mouse)
    let wheelRAF = null;
    let wheelDeltaAccum = 0;
    let albumDeltaAccum = 0;
    let wheelLastXY;
    let albumDeltaTimer;
    let lastZoomScrollTime = 0;
    function applyAccumulatedZoom() {
        wheelRAF = null;
        const delta = wheelDeltaAccum;
        wheelDeltaAccum = 0;
        if (delta === 0 || !PVI.fullZm) return;
        PVI.resize(delta, wheelLastXY);
    }

    async function injectCss(file, text, inHead) {
        let css = "";
        if (file) {
            css = await chrome.runtime.sendMessage({ cmd: "get_file", file });
        }
        if (text) {
            css += text;
        }

        let style = doc.createElement('style');
        style.textContent = css;
        if (inHead) {
            doc.head.appendChild(style);
        } else {
            PVI.ROOT?.shadowRoot?.appendChild(style);
        }
    }

    async function injectJs(file) {
        const code = await chrome.runtime.sendMessage({ cmd: "get_file", file });
        Function(code)();
    }

    function transitionOnce() {
        if (!PVI.DIV) return;
        clearTimeout(PVI.timers.transitionOnce);
        PVI.DIV.classList.add("transition-all");
        PVI.timers.transitionOnce = setTimeout(() => PVI.DIV.classList.remove("transition-all"), 100);
    }

    function computeStyles() {
        PVI.DBOX = {};
        PVI.DIV.style.border = "";
        PVI.DIV.style.boxShadow = "";

        const x = win.getComputedStyle(PVI.DIV);

        // temporarely until EXT rule is updated
        PVI.DIV.style.border = x.border;
        PVI.DIV.style.boxShadow = x.boxShadow;

        let y = {
            mt: "marginTop",
            mr: "marginRight",
            mb: "marginBottom",
            ml: "marginLeft",
            bt: "borderTopWidth",
            br: "borderRightWidth",
            bb: "borderBottomWidth",
            bl: "borderLeftWidth",
            pt: "paddingTop",
            pr: "paddingRight",
            pb: "paddingBottom",
            pl: "paddingLeft",
        };
        let p;
        for (const z in y) {
            if (z[0] === "m") PVI.DBOX[z] = parseInt(x[y[z]], 10);
            if (z[1] === "t" || z[1] === "b") {
                p = z[1] + (z[0] === "p" ? "p" : "bm");
                PVI.DBOX[p] = (PVI.DBOX[p] || 0) + parseInt(x[y[z]], 10);
            }
            p = (z[1] === "l" || z[1] === "r" ? "w" : "h") + (z[0] === "m" ? "m" : "pb");
            PVI.DBOX[p] = (PVI.DBOX[p] || 0) + parseInt(x[y[z]], 10);
        }
        PVI.anim = {
            maxDelay: 0,
        };
        y = "transition";
        if (x[y + "Property"]) {
            p = /,\s*/;
            p = [x[y + "Property"].split(p), x[y + "Duration"].replace(/initial/g, "0s").split(p)];
            PVI.anim.css = x[y] || PVI.DIV.style[y];
            ["opacity", "left", "top", "width", "height"].forEach(function (el) {
                var idx = p[0].indexOf(el),
                    val = parseFloat(p[1][idx]) * 1e3;
                if (val > 0 && idx > -1) {
                    PVI.anim[el] = val;
                    if (val > PVI.anim.maxDelay) PVI.anim.maxDelay = val;
                    if (el === "opacity" && x.opacity) PVI.DIV.opacity = "" + Math.max(0.01, x.opacity);
                }
            });
        }

        let s = win.getComputedStyle(PVI.CUR);
        PVI.wh.curW = parseInt(s.width, 10) || PVI.wh.curW;
        PVI.wh.curH = parseInt(s.height, 10) || PVI.wh.curH;
        s = win.getComputedStyle(PVI.LDR);
        PVI.wh.ldrW = parseInt(s.width, 10) || PVI.wh.ldrW;
        PVI.wh.ldrH = parseInt(s.height, 10) || PVI.wh.ldrH;
    }

    // Mirrors the picture; a video mirrors inside its player, so the controls stay readable.
    var flip = function (ori) {
        const el = PVI.CNT === PVI.VIDEOJS ? PVI.VID : PVI.CNT;
        if (!el.scale) el.scale = { h: 1, v: 1 };
        el.scale[ori ? "h" : "v"] *= -1;
        ori = el.scale.h !== 1 || el.scale.v !== 1 ? "scale(" + el.scale.h + "," + el.scale.v + ")" : "";
        if (el.curdeg) ori += " rotate(" + el.curdeg + "deg)";
        el.style.transform = ori;
    };


    var rotate = function (deg) {
        if (!PVI.DIV) return;
        deg = typeof deg === 'number' ? deg : (deg ? 90 : -90);
        PVI.DIV.curdeg = ((PVI.DIV.curdeg + deg) % 360 + 360) % 360;
        // a video turns inside its player instead, so the player's controls stay upright
        const popupDegrees = PVI.popupRotation();
        PVI.DIV.style.transform = popupDegrees ? "rotate(" + popupDegrees + "deg)" : "";
        PVI.DIV.dataset.rotate = popupDegrees;
        if (PVI.VIDEOJS) PVI.VIDEOJS.dataset.rotate = PVI.CNT === PVI.VIDEOJS ? PVI.DIV.curdeg : 0;
        if (deg === 0) return;
        const isVideo = PVI.CNT === PVI.VIDEOJS;
        if (isVideo) PVI.setPlayerNaturalSize();
        if (!PVI.fullZm) {
            PVI.show();
        } else if (isVideo && deg % 180) {
            // a quarter turn reshapes a video's player, which keeps its zoom by swapping its size
            PVI.m_move([true, null, parseInt(PVI.DIV.style.height, 10), parseInt(PVI.DIV.style.width, 10)]);
        } else {
            PVI.m_move();
        }
    }


    async function canvasToPng(el) {
        const canvas = doc.createElement('canvas');
        canvas.width = el.videoWidth || el.naturalWidth || el.clientWidth;
        canvas.height = el.videoHeight || el.naturalHeight || el.clientHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
        return new Promise((resolve, reject) => {
            try {
                canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Image export failed")), 'image/png');
            } catch (error) {
                reject(error);
            }
        });
    }

    async function imgToPngBlob() {
        try {
            return await canvasToPng(PVI.IMG);
        } catch (error) { }

        // try workaround with CORS
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => canvasToPng(img).then(resolve).catch(reject);
            img.onerror = () => reject(new Error('Failed to load image'));
            img.src = PVI.IMG.src;
        });
    }

    async function vidToPngBlob(vid) {
        try {
            return await canvasToPng(vid);
        } catch (error) { }

        // try workaround with CORS
        const offscreenVid = doc.createElement("video");
        offscreenVid.crossOrigin = "anonymous";
        offscreenVid.src = vid.currentSrc || vid.src;
        offscreenVid.currentTime = vid.currentTime;
        await new Promise((resolve, reject) => {
            offscreenVid.onseeked = resolve;
            offscreenVid.onerror = () => reject(new Error("CORS or load failure"));
        });
        setTimeout(() => {
            offscreenVid.removeAttribute("src");
            offscreenVid.load();
        }, 100);

        return await canvasToPng(offscreenVid);
    }

    var copyImg = async function () {
        try {
            PVI.showMsg(_("COPY_IMG_START"));
            let blob;
            if (PVI.isVideo()) {
                blob = await vidToPngBlob(PVI.VID);
            } else {
                blob = await imgToPngBlob(PVI.IMG.src);
            }

            await navigator.clipboard.write([
                new ClipboardItem({ [blob.type]: blob })
            ]);
            PVI.showMsg(_("COPY_IMG_DONE"));
        } catch (err) {
            console.error("Failed to copy image: ", err);
            PVI.showMsg(_("COPY_IMG_FAIL") + `: ${err.message}`);
        }
    }

    var copyToClipboard = function (text, msg) {
        PVI.timers.copy = undefined;
        if (!text) return;
        var oncopy = function (ev) {
            this.removeEventListener(ev.type, oncopy);
            ev.clipboardData.setData("text/plain", text);
            ev.preventDefault();
        };
        doc.addEventListener("copy", oncopy);
        doc.execCommand("copy");
        PVI.showMsg(_(msg));
    }

    var copyUrls = function (e, caption) {
        if (PVI.timers.copy) clearTimeout(PVI.timers.copy);
        let isDouble = !!PVI.timers.copy;
        let text = "";
        let msg = "COPY_URL_DONE";

        if (isDouble && e.type === "keydown" || caption) {
            text = PVI.TRG.IMGS_caption || "";
            msg = "COPY_CAPTION_DONE";
        } else if (PVI.TRG?.IMGS_album && (PVI.galleryState === 2 || isDouble)) {
            text = getAlbumClean().join("\n");
            msg = "COPY_URLS_DONE";
        }

        if (!text) {
            text = getSrc() || "";
        }

        PVI.timers.copy = setTimeout(copyToClipboard, isDouble || caption ? 0 : 500, text, msg);
    }

    var getSrc = function () {
        let src = PVI.EXTENSION?.IFRAME?.src || (PVI.isVideo() ? PVI.PLAYER?.src() : PVI.CNT.src);
        return src;
    }

    var getAlbumClean = function () {
        const album = PVI.stack[PVI.TRG.IMGS_album] || [];
        if (album.length === 0) return [];

        const urls = [];
        for (let i = 1; i < album.length; i++) {
            let item = album[i];
            if (item[1]?.startsWith?.("<imagus-extension")) {
                const match = item[1].match(/url="([^"]+)"/);
                if (match) item = match[1];
            }
            let url = Array.isArray(item) ? item[0] : item;
            url = Array.isArray(url) ? url[0] : url;
            url = url?.replace?.(/^#/, "");
            if (url && !url.startsWith("data:image")) {
                urls.push(url);
            }
        }
        return urls;
    }

    // `how` is "tab", "bg" (background tab), or "popup" (popup window).  Without it, the
    // toolbar click's button and modifiers decide.
    var openTab = async function (e, how) {
        let src = getSrc();
        if (PVI.galleryState === 2 && PVI.TRG?.href) {
            src = PVI.TRG.href
        }
        if (src) {
            src = src.replace(rgxHash, "");
            if (PVI.isVideo()) {
                src += "#imagus_time=" + Math.floor(PVI.PLAYER.currentTime());
            }
            how ??=
                e.shiftKey && e.button === undefined || e.ctrlKey && e.button === 0 || e.button === 1 ? "bg" :
                e.shiftKey && e.button === 0 || e.ctrlKey ? "popup" :
                "tab";

            if (how === "bg") {
                Port.send({ cmd: "open", url: src, active: false });

            } else if (how === "popup") {
                const w = PVI.PLAYER?.videoWidth() || PVI.CNT.naturalWidth || PVI.CNT.clientWidth || 0;
                const h = PVI.PLAYER?.videoHeight() || PVI.CNT.naturalHeight || PVI.CNT.clientHeight || 0;
                Port.send({
                    cmd: "open",
                    url: src,
                    active: true,
                    inWindow: true,
                    width: Math.min(w, window.screen.width),
                    height: Math.min(h, window.screen.height),
                    top: Math.max(0, Math.floor((window.screen.height - h) / 2)),
                    left: Math.max(0, Math.floor((window.screen.width - w) / 2)),
                });

            } else {
                Port.send({ cmd: "open", url: src, active: true });
            }

            if (how !== "bg" && !PVI.fullZm) PVI.reset();
        }
    }

    var isUrlIgnored = function(url) {
        if (!cfg.hz.grantUrlsEnabled || !cfg.grantUrls?.length || !url) return false;

        if (Array.isArray(url)) {
            return url.some(checkUrl);
        } else if (typeof url === "string") {
            return checkUrl(url);
        }

        function checkUrl(url) {
            for (const g of cfg.grantUrls) {
                try {
                    if (g.op[1] && typeof g.url === "string") {
                        g.url = new RegExp(g.url, "i");
                    }
                    if (g.op[0] === "!" && Grants.matches(url, g)) {
                        console.log(`Imagus ignore element with url: ${url}`);
                        return true;
                    }
                } catch (error) {
                    console.error("Error processing grants:", error);
                }
            }
        }
    }

    var pdsp = function (e, d, p) {
        if (!e || !e.preventDefault || !e.stopPropagation) return;
        if (d === undefined || d === true) e.preventDefault();
        if (p !== false) e.stopImmediatePropagation();
    };

    var imageSendTo = function (sf) {
        if ((!sf.url && !sf.name && !sf.url) || (sf.url && !/^http/.test(sf.url))) {
            alert(_("INVALID_URL") + ": " + sf.url.slice(0, sf.url.indexOf(":") + 1));
            return;
        }
        var i = 0;
        var urls = [];
        var hosts = cfg.tls.sendToHosts;
        for (; i < hosts.length; ++i)
            if (sf.host === i || (sf.host === undefined && hosts[i][0][0] === "+"))
                urls.push(hosts[i][1].replace("%url", encodeURIComponent(sf.url)).replace("%raw_url", sf.url));
        Port.send({ cmd: "open", url: urls, active: sf.active });
    };

    var checkBG = function (imgs) {
        if (imgs)
            if (Array.isArray((imgs = imgs.match(/\burl\(([^'")][^)]*|"[^"\\]+(?:\\.[^"\\]*)*|'[^'\\]+(?:\\.[^'\\]*)*)(?=['"]?\))/g)))) {
                var i = imgs.length;
                while (i--) imgs[i] = imgs[i].slice(/'|"/.test(imgs[i][4]) ? 5 : 4);
                return imgs;
            }
        return null;
    };

    var checkIMG = function (node) {
        var nname = node.nodeName.toUpperCase();
        if (nname === "IMG" || node.type === "image" || nname === "EMBED") return node.src;
        else if (nname === "CANVAS") return node.toDataURL();
        else if (nname === "OBJECT" && node.data) return node.data;
        else if (nname === "AREA") {
            var img = doc.querySelector('img[usemap="#' + node.parentNode.name + '"]');
            return img.src;
        } else if (nname === "VIDEO") {
            nname = doc.createElement("canvas");
            nname.width = node.clientWidth;
            nname.height = node.clientHeight;
            nname.getContext("2d").drawImage(node, 0, 0, nname.width, nname.height);
            return nname.toDataURL("image/jpeg");
        } else if (nname === "SVG") {
            const svg = new XMLSerializer().serializeToString(node);
            return `data:image/svg+xml;base64,${btoa(svg)}`;
        } else if (node.poster) {
            return node.poster;
        }
        return null;
    };

    var mdownstart, winW, winH, topWinW, topWinH;
    var rgxHash = /#(?![?!].).*/;
    var rgxIsSVG = /\.svgz?$/i;
    // var rgxIsSVG = /\.svgz?$|^data:image\/svg/i;
    var viewportDimensions = function (targetDoc) {
        var d = targetDoc || doc;
        d = (d.compatMode === "BackCompat" && d.body) || d.documentElement;
        var w = d.clientWidth;
        var h = d.clientHeight;
        if (targetDoc) return { width: w, height: h };
        if (w === winW && h === winH) return;
        winW = w;
        winH = h;
        topWinW = w;
        topWinH = h;
    };

    var releaseFreeze = function (e) {
        if (typeof PVI.freeze === "number") {
            PVI.freeze = !isDisabled();
            return;
        }
        if (e.type === "mouseup") {
            if ([1, 3, 4].includes(e.button)) {
                if (e.button === 1 && PVI.TBAR?.contains(e.target)) {
                    // middle click on the toolbar
                    PVI.tbarClick(e);
                } else {
                    PVI.key_action(e);
                }
                return;
            }
            if (e.target !== PVI.ROOT || PVI.fullZm || e.button !== 0) return;
            if (e.ctrlKey || e.shiftKey || e.altKey) return;
            if (PVI.md_x !== e.clientX || PVI.md_y !== e.clientY) return;
            PVI.reset(true);
            return;
        }
        if (PVI.keyup_freeze_on) PVI.keyup_freeze();
    };

    var onMouseDown = function (e) {
        if (!cfg || !e.isTrusted || PVI.state < 0) return;
        const root = doc.compatMode && doc.compatMode[0] === "B" ? doc.body : doc.documentElement;
        if (e.clientX >= root.clientWidth || e.clientY >= root.clientHeight) return;
        const target = e.composedPath?.()[0];

        const isRightButton = e.button === 2;
        let shouldFreeze = isRightButton && PVI.freeze && PVI.SRC !== undefined && !isDisabled();

        if (PVI.fireHide && PVI.state < 3 && !shouldFreeze) {
            PVI.m_over({ relatedTarget: PVI.TRG });
            if (!PVI.freeze || PVI.lastScrollTRG) PVI.freeze = 1;
            return;
        }
        if (e.button === 0) {
            if (PVI.isVideo() && target?.closest?.(".vjs-control-bar")) return;

            if (PVI.fullZm) {
                if (e.fromIframe) return;
                if (e.ctrlKey || PVI.CAP.contains(target) || PVI.fullZm === 2) {
                    mdownstart = true;
                    pdsp(e);
                    PVI.fullZm = 3;
                    PVI.setCursor("grabbing");
                    PVI.DIV.classList.add("dragging");
                    if (PVI.CUR) PVI.CUR.classList.remove("show");
                    win.addEventListener("mouseup", PVI.fzDragEnd, true);
                }
                return;
            }
            if (target === PVI.CNT) {
                PVI.md_x = e.clientX;
                PVI.md_y = e.clientY;
                return;
            }
            if (PVI.fireHide) PVI.m_over({ relatedTarget: PVI.TRG, clientX: e.clientX, clientY: e.clientY });
            if (!PVI.freeze || PVI.lastScrollTRG) PVI.freeze = 1;

            if (PVI.iFrame) {
                chrome.runtime.sendMessage({
                    cmd: "from_frame",
                    event: serializeEvent(e),
                });
            }

            return;
        }

        // middle button pressed
        if (e.button === 1 && (
                PVI.TBAR.contains(target) || // on the toolbar
                PVI.state === 4 && PVI.keymap?.usesKey("M1") // visible and the middle button is bound
            )
        ) {
            e.preventDefault();
            return;
        }

        if (!isRightButton) return;
        if (cfg.hz.actTrigger === "m2") {
            if (enableUntilPageReload()) shouldFreeze = isDisabled();
            if (PVI.fireHide && shouldFreeze) {
                PVI.SRC = { m2: PVI.SRC === null ? PVI.TRG.IMGS_c_resolved : PVI.SRC.m2 || PVI.SRC };
            }
            PVI.freeze = isDisabled() ? 1 : 0;
        } else if (PVI.keyup_freeze_on) {
            PVI.keyup_freeze();
            PVI.freeze = PVI.freeze ? 1 : 0;
        }
        mdownstart = e.timeStamp;
        PVI.md_x = e.clientX;
        PVI.md_y = e.clientY;

        if (target?.href || target?.parentNode?.href) {
            e.preventDefault();
        }

        if (PVI.iFrame) {
            chrome.runtime.sendMessage({
                cmd: "from_frame",
                event: serializeEvent(e),
            });
            return;
        }

        if (PVI.state > 2 && (cfg.hz.fzOnPress === 1 || cfg.hz.fzOnPress === 2) && !PVI.fullZm) {
            clearTimeout(PVI.timers.cursor_hide);
            clearTimeout(PVI.timers.cursor_wait);
            if (target) {
                const oldCursor = target.style.cursor;
                const oldTarget = target;
                oldTarget.style.cursor = "progress";
                PVI.timers.cursor_wait = setTimeout(() => oldTarget.style.cursor = oldCursor, 300);
            }
        }
    };

    var onContextMenu = function (e) {
        if (PVI.state < 0) return;

        if (e.button === 2) {
            PVI.contextEvent = e;
        }

        const isCursorMoved = Math.abs(PVI.md_x - e.clientX) > 5 || Math.abs(PVI.md_y - e.clientY) > 5;
        if (!mdownstart || e.button !== 2 || isCursorMoved) {
            if (mdownstart) mdownstart = null;

            if (
                e.button === 2 &&
                (!PVI.fireHide || PVI.state > 2) &&
                isCursorMoved &&
                cfg.hz.actTrigger === "m2" &&
                !isDisabled()
            ) {
                pdsp(e);
            }
            return;
        }

        const elapsed = e.timeStamp - mdownstart >= 300;
        mdownstart = null;

        const shouldFullZoom = PVI.state > 2 && ((elapsed && cfg.hz.fzOnPress === 2) || (!elapsed && !PVI.fullZm && cfg.hz.fzOnPress === 1));

        if (shouldFullZoom) {
            PVI.runShortcutAction(PVI.fullZm || e.shiftKey ? "view.fullZoomOtherMode" : "view.fullZoom");
            pdsp(e);
            return;
        }

        var hasAltSrc = PVI.state < 3 && PVI.SRC && PVI.SRC.m2 !== undefined;

        if (hasAltSrc) {
            if (elapsed) return;
            PVI.load(PVI.SRC.m2);
            PVI.SRC = undefined;
            pdsp(e);
            return;
        }

        if (elapsed && PVI.state > 2 && !PVI.fullZm && cfg.hz.fzOnPress === 1) {
            return;
        }

        if (PVI.DIV.contains(e.target) || e.target === PVI.ROOT) {
            pdsp(e, false);
        } else if (e.ctrlKey && !elapsed && !e.shiftKey && !e.altKey && cfg.tls.opzoom && PVI.state < 2) {
            const tags = ['IMG', 'VIDEO', 'SVG', 'CANVAS', 'EMBED', 'OBJECT', 'AREA'];
            const elements = getElementsFromPoint(e.clientX, e.clientY) || [];
            const target = elements.find(e => tags.includes(e?.nodeName?.toUpperCase())) || elements[0];
            if (!target) return;
            const imgSrc = checkIMG(target) || checkBG(win.getComputedStyle(target).backgroundImage);

            if (imgSrc) {
                PVI.TRG = PVI.nodeToReset = target;
                PVI.fireHide = true;
                savePointerPos(e);
                PVI.set(Array.isArray(imgSrc) ? imgSrc[0] : imgSrc);
                pdsp(e);
            }
        }
    };

    function getElementFromPoint(x, y) {
        return PVI.ROOT?.shadowRoot?.elementFromPoint(x, y) || doc.elementFromPoint(x, y);
    }

    function getElementsFromPoint(x, y, importantFirst = true) {
        let limit = 20;
        let elements = doc.elementsFromPoint(x, y);
        while (elements?.[0]?.shadowRoot && limit-- > 0) {
            let newElems = elements[0].shadowRoot.elementsFromPoint(x, y);
            newElems = newElems.filter(e => elements[0].shadowRoot.contains(e));
            if (!newElems.length) break;
            elements.unshift(...newElems);
        }

        if (importantFirst) {
            const importantTags = ['VIDEO', 'IMG', 'A'];
            elements.sort((a, b) => {
                const A = a?.nodeName?.toUpperCase() || '';
                const B = b?.nodeName?.toUpperCase() || '';
                const aImportant = importantTags.includes(A) || A.includes('PLAYER');
                const bImportant = importantTags.includes(B) || B.includes('PLAYER');
                return bImportant - aImportant;
            });
        }

        // TODO: perhaps we should also get elements with "pointer-events: none"
        return elements;
    }

    async function download(msg, ev) {
        if (!msg) PVI.showMsg(_("DOWNLOAD_START"));
        let src = msg?.url || getSrc();

        if (PVI.galleryState === 2) {
            let album = PVI.stack[PVI.TRG?.IMGS_album] || [];
            if (album.length) {
                src = album[album[0]]?.[0] || src;
                if (Array.isArray(src)) src = src[0];
            }
        }

        if (!src) return;

        if (msg?.alterDownload) {
            try {
                let resp = await fetch(src);
                if (!resp.ok) {
                    resp = await fetch(src, { credentials: "include" });
                }
                if (!resp.ok) {
                    throw new Error(`${resp.status} ${resp.statusText}`);
                }
                resp = await resp.blob();
                msg.url = URL.createObjectURL(resp);
                msg.urlName = src.substr(src.lastIndexOf('/') + 1).split('#')[0].split('?')[0];
                if (platform === "firefox") {
                    msg.blob = resp;
                }

                Port.send(msg);
            } catch(e) {
                PVI.showMsg(_("DOWNLOAD_FAILED") + ": " + (e.message || e));
            }

        } else {
            const album = PVI.stack[PVI.TRG.IMGS_album] || [];
            const filename = album.length ?
                album[album[0]]?.[3] :
                PVI.TRG.IMGS_filename || PVI.CNT.filename || PVI.VID.filename || PVI.IMG.filename;

            const topDomain = /^.*?((?:[^./]*\.)?(?:[^./]{2,3}\.)?[^./?#]+)($|\?|\/|#).*/;
            const urlPrefix = /^(https?:\/\/)?(www\.)?/;
            const link = PVI.TRG?.href || PVI.TRG?.IMGS_c || PVI.TRG?.IMGS_c_resolved?.URL || "";

            const pageDomain = win.location.hostname.replace(urlPrefix, "").replace(topDomain, "$1").toLowerCase();
            const linkDomain = new URL(link).hostname.replace(urlPrefix, "").replace(topDomain, "$1").toLowerCase();
            const fileDomain = new URL(src).hostname.replace(urlPrefix, "").replace(topDomain, "$1").toLowerCase();

            const type = PVI.isVideo() ? "video" : PVI.CNT.audio ? "audio" : "img";
            Port.send({
                cmd: "download",
                url: src,
                priorityExt: src.match(/#([\da-z]{3,4})$/)?.[1],
                ext: { img: "jpg", video: "mp4", audio: "mp3" }[type],
                filename,
                pageDomain,
                linkDomain,
                fileDomain,
            });
        }
    }

    function isVideoUrl(src) {
        return (
            /^[^?#]+\.(?:m(?:4[abprv]|p[34])|og[agv]|flac|webm|mov|mk[av]|f4v|mpd|m3u8)(?:$|[?#])/i.test(src) ||
            /#(mp[34]|og[gv]|webm|video)$/i.test(src)
        )
    }

    function isTextInput(target) {
        const nodeName = target?.nodeName?.toUpperCase();
        return !!target && (!!target.isContentEditable || nodeName === "INPUT" || nodeName === "TEXTAREA");
    }

    function seekMediaBy(seconds, e) {
        const time = PVI.PLAYER.currentTime() + seconds;
        PVI.PLAYER.currentTime(Math.max(0, time));
        PVI.PLAYER.userActive(true);
        e.preventDefault?.();
    }

    function changeMediaVolume(delta) {
        PVI.PLAYER.volume(Math.max(0, Math.min(1, PVI.PLAYER.volume() + delta)));
        PVI.PLAYER.userActive(true);
        if (delta > 0) {
            PVI.PLAYER.muted(false);
        }
    }

    function changeMediaSpeed(delta) {
        const rate = Math.round((PVI.PLAYER.playbackRate() + delta) * 100) / 100;
        PVI.PLAYER.playbackRate(rate);
    }

    function stepMediaFrame(direction) {
        if (PVI.isAudio) {
            PVI.PLAYER.currentTime(PVI.PLAYER.currentTime() + direction * 4);
        } else {
            PVI.PLAYER.pause();
            PVI.PLAYER.currentTime(PVI.PLAYER.currentTime() + direction / 30);
        }
    }

    function setResizeMode(mode, e) {
        PVI.resizeMode = cfg.hz.resizeMode = mode;
        if (cfg.hz.resizeModeType === "memory") {
            Port.send({ cmd: "savePrefs", prefs: { hz: { resizeMode: PVI.resizeMode } } });
        }

        if (PVI.fullZm) {
            transitionOnce();
            PVI.resize(PVI.resizeMode);
        } else {
            PVI.fzEnable(e, PVI.resizeMode);
        }
    }

    // What each action in common/keybindings.js does when its shortcut is pressed.  A handler
    // that returns false leaves the event to the page; otherwise the event stops here.
    var shortcutActions = {
        "popup.reset": function (e) {
            if (PVI.state < 3 && PVI.fireHide) {
                PVI.m_over({ relatedTarget: PVI.TRG });
                return;
            }
            // leave the key to the browser, so it can exit fullscreen
            if (PVI.isFullscreenVideo()) return false;
            PVI.hide(e);
        },
        "media.playPause": function (e) {
            if (e.repeat) {
                // held down: play at double speed until it's released (see keyup_pause)
                if (PVI.pauseIsDown === 1) {
                    PVI.pauseIsDown = 2;
                    PVI.playerIsPaused = PVI.PLAYER.paused();
                    PVI.PLAYER.play();
                    PVI.PLAYER.playbackRate(2);
                    PVI.PLAYER.options({ inactivityTimeout: 0 });
                    PVI.PLAYER.controls(true);
                    PVI.PLAYER.userActive(true);
                }
            } else {
                PVI.pauseIsDown = 1;
                PVI.pauseKey = shortcut.key(e)[0];
                win.addEventListener("keyup", PVI.keyup_pause, true);
            }
        },
        "general.preload": function () {
            PVI.preload();
        },
        "general.toggleSite": function () {
            chrome.runtime.sendMessage({ cmd: "toggle" });
        },
        "save.save": function (e) {
            if (!e.repeat) {
                download(null, e);
            }
        },
        "save.copyImage": function () {
            copyImg();
        },
        "save.copyUrl": function (e) {
            copyUrls(e);
        },
        "view.zoomIn": function () {
            PVI.resize("+");
        },
        "view.zoomOut": function () {
            PVI.resize("-");
        },
        "album.grid": function () {
            PVI.gallery();
        },
        "view.hiRes": function () {
            PVI.hiResToggle({ shiftKey: false });
        },
        "view.hiResDefault": function () {
            PVI.hiResToggle({ shiftKey: true });
        },
        "view.fullZoom": function () {
            if (PVI.fullZm) PVI.fzDisable();
            else PVI.fzEnable({ shiftKey: false });
        },
        "view.fullZoomOtherMode": function () {
            PVI.fzEnable({ shiftKey: true });
        },
        "media.controls": function () {
            PVI.PLAYER.controls(!PVI.PLAYER.controls());
        },
        "media.forward": function (e) {
            seekMediaBy(5, e);
        },
        "media.back": function (e) {
            seekMediaBy(-5, e);
        },
        "media.forwardLong": function (e) {
            seekMediaBy(15, e);
        },
        "media.backLong": function (e) {
            seekMediaBy(-15, e);
        },
        "media.volumeUp": function () {
            changeMediaVolume(0.05);
        },
        "media.volumeDown": function () {
            changeMediaVolume(-0.05);
        },
        "media.faster": function () {
            changeMediaSpeed(0.05);
        },
        "media.slower": function () {
            changeMediaSpeed(-0.05);
        },
        "album.next": function () {
            PVI.album(1, true);
        },
        "album.previous": function () {
            PVI.album(-1, true);
        },
        "album.forward5": function () {
            PVI.album(5, true);
        },
        "album.back5": function () {
            PVI.album(-5, true);
        },
        "album.first": function () {
            PVI.album(true, true);
        },
        "album.last": function () {
            PVI.album(false, true);
        },
        "album.jump": function () {
            const album = PVI.stack[PVI.TRG.IMGS_album];
            const search = prompt("#", album.search || "") || null;
            if (search) {
                album.search = search;
                PVI.album(search, true);
            } else {
                // cancelling the prompt goes to the last item
                PVI.album(false, true);
            }
        },
        "media.nextFrame": function () {
            stepMediaFrame(1);
        },
        "media.previousFrame": function () {
            stepMediaFrame(-1);
        },
        ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(tenths => ["media.jumpTo" + tenths * 10, function () {
            PVI.PLAYER.currentTime(PVI.PLAYER.duration() * (tenths / 10));
            PVI.PLAYER.userActive(true);
        }])),
        "view.sizeNatural": function (e) {
            setResizeMode(RESIZE_MODE.ORIG, e);
        },
        "view.sizeFit": function (e) {
            setResizeMode(RESIZE_MODE.FIT, e);
        },
        "view.sizeFitWidth": function (e) {
            setResizeMode(RESIZE_MODE.FITW, e);
        },
        "view.sizeFitHeight": function (e) {
            setResizeMode(RESIZE_MODE.FITH, e);
        },
        "view.sizeFitBoth": function (e) {
            setResizeMode(RESIZE_MODE.FITBOTH, e);
        },
        "view.sizeZoomLock": function (e) {
            setResizeMode(RESIZE_MODE.ZOOMLOCK, e);
        },
        "view.scaleUp": function () {
            if (!PVI.fullZm && PVI.state > 2) {
                cfg.hz.scaleUp = !cfg.hz.scaleUp;
                Port.send({ cmd: "savePrefs", prefs: { hz: { scaleUp: cfg.hz.scaleUp } } });
                PVI.show();
            }
        },
        "view.fullSpace": function () {
            cfg.hz.fullspace = !cfg.hz.fullspace;
            Port.send({ cmd: "savePrefs", prefs: { hz: { fullspace: cfg.hz.fullspace } } });
            PVI.show();
        },
        "view.fullscreen": function () {
            PVI.toggleFullscreen();
        },
        "view.flipVertical": function () {
            flip(0);
        },
        "view.flipHorizontal": function () {
            flip(1);
        },
        "view.rotateLeft": function () {
            rotate(false);
        },
        "view.rotateRight": function () {
            rotate(true);
        },
        "caption.wrap": function () {
            if (PVI.CAP) PVI.CAP.style.whiteSpace = PVI.CAP.style.whiteSpace === "nowrap" ? "normal" : "nowrap";
            cfg.hz.capWrapByDef = !cfg.hz.capWrapByDef;
            Port.send({ cmd: "savePrefs", prefs: { hz: { capWrapByDef: cfg.hz.capWrapByDef } } });
        },
        "caption.cycle": function () {
            let captionState;
            switch (PVI.CAP.state) {
                case 0:
                    captionState = cfg.hz.capWH || cfg.hz.capText ? 1 : 2;
                    break;
                case 2:
                    captionState = 0;
                    break;
                default:
                    captionState = cfg.hz.capWH && cfg.hz.capText ? 0 : 2;
            }
            PVI.CAP.state = captionState;
            PVI.CAP.style.display = "none";
            PVI.updateCaption();
            PVI.show();
        },
        "general.history": function () {
            PVI.history(false);
        },
        "general.autoHistory": function () {
            PVI.history(true);
        },
        "open.sendTo": function () {
            if (PVI.CNT === PVI.IMG) imageSendTo({ url: PVI.CNT.src, active: true });
        },
        "open.sendToBackground": function () {
            if (PVI.CNT === PVI.IMG) imageSendTo({ url: PVI.CNT.src, active: false });
        },
        "open.tab": function (e) {
            openTab(e, "tab");
        },
        "open.backgroundTab": function (e) {
            openTab(e, "bg");
        },
        "open.window": function (e) {
            openTab(e, "popup");
        },
        "general.preferences": function () {
            Port.send({ cmd: "options" });
            if (!PVI.fullZm) PVI.reset();
        },
        "general.editSiteRule": function () {
            Port.send({ cmd: "edit_site_rule" });
            if (!PVI.fullZm) PVI.reset();
        },
        "media.mute": function () {
            if (PVI.CNT !== PVI.VIDEOJS) return false;
            PVI.PLAYER.muted(!PVI.PLAYER.muted());
        },
    };


    var PVI = {
        TRG: null,
        DIV: null,
        IMG: null,
        CAP: null,
        LDR: null,
        CUR: null,
        PREVIEW: null,
        POSTVIEW: null,
        HLP: doc.createElement("a"),
        anim: {},
        stack: {},
        timers: {},
        resolving: [],
        lastTRGStyle: { cursor: null, outline: null },
        wh: {
            ldrW: 38, ldrH: 38,
            curW: 38, curH: 38,
        },
        iFrame: isInIframe(),

        /* state
            -1 - turned off
            0 - uninitialized - PVI.DIV not created
            1 - hidden - PVI.DIV and PVI.LDR are in the DOM, but not displayed
            2 - hiding - PVI.DIV or PVI.LDR is hiding
            3 - loading - PVI.LDR is visible, but PVI.IMG is hidden
            4 - visible - PVI.IMG is visible
        */
        state: null,
        setState: function (state, force) {
            if (PVI.state !== -1 || force) {
                PVI.state = state;
                if (!PVI.iFrame) {
                    chrome.runtime.sendMessage({ cmd: "to_frame", state: PVI.state, fullZm: PVI.fullZm });
                }
            }
        },

        /* gallery state
            0 - not initialized
            1 - ready, hidden
            2 - visible
        */
        galleryState: 0,

        rgxHTTPs: /^https?:\/\/(?:www\.)?/,
        pageProtocol: win.location.protocol.replace(/^(?!https?:).+/, "http:"),
        palette: {
            load: "rgb(255, 255, 255)",
            R_load: "rgb(255, 204, 204)",
            res: "rgb(222, 255, 205)",
            R_res: "rgb(255, 234, 128)",
            R_js: "rgb(200, 200, 200)",
            pile_fg: "#000",
            pile_bg: "rgb(255, 255, 0)",
        },

        convertSieveRegexes: function () {
            let s = cfg.sieve,
                i;
            if (!Array.isArray(s) || !(i = s.length) || typeof (s[0].link || s[0].img) !== "string") return;
            while (i--) {
                if (s[i].link) s[i].link = RegExp(s[i].link, "i");
                if (s[i].img) s[i].img = RegExp(s[i].img, "i");
            }
        },

        create: function () {
            if (PVI.DIV || PVI.state < 0) return;

            PVI.ROOT = doc.createElement("div");
            PVI.ROOT.classList.add("imagus");
            PVI.ROOT.attachShadow({ mode: "open" });
            PVI.ROOT.style.display = "none";
            doc.documentElement.appendChild(PVI.ROOT);

            PVI.HLP = doc.createElement("a");
            PVI.DIV = doc.createElement("div");
            PVI.VID = doc.createElement("video");
            PVI.IMG = doc.createElement("img");
            PVI.CNT = PVI.IMG;
            PVI.LDR = PVI.IMG.cloneNode(false);
            PVI.CUR = doc.createElement("div");
            PVI.HVR = doc.createElement("div");
            PVI.GLR = doc.createElement("div");
            PVI.MSG = doc.createElement("div");
            PVI.PREVIEW = doc.createElement("div");
            PVI.POSTVIEW = doc.createElement("div");
            PVI.DIV.IMGS_ = PVI.DIV.IMGS_c = PVI.VID.IMGS_ = PVI.VID.IMGS_c = PVI.IMG.IMGS_ = PVI.IMG.IMGS_c = true;

            PVI.DIV.id = "imagus-popup";
            if (!cfg.hz.displayMessages) PVI.DIV.classList.add("no-messages");
            if (!cfg.hz.useAnimations) PVI.DIV.classList.add("no-animations");
            PVI.DIV.curdeg = 0;

            PVI.LDR.alt = "";
            PVI.LDR.id = "imagus-loader";
            PVI.LDR.draggable = false;
            PVI.LDR.src =
                "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOng9Imh0dHA6Ly93d3cudzMub3JnLzE5OTkveGxpbmsiIHZpZXdCb3g9IjAgMCAxMDAgMTAwIiBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJ4TWluWU1pbiBub25lIj48Zz48cGF0aCBpZD0icCIgZD0iTTMzIDQyYTEgMSAwIDAgMSA1NS0yMCAzNiAzNiAwIDAgMC01NSAyMCIvPjx1c2UgeDpocmVmPSIjcCIgdHJhbnNmb3JtPSJyb3RhdGUoNzIgNTAgNTApIi8+PHVzZSB4OmhyZWY9IiNwIiB0cmFuc2Zvcm09InJvdGF0ZSgxNDQgNTAgNTApIi8+PHVzZSB4OmhyZWY9IiNwIiB0cmFuc2Zvcm09InJvdGF0ZSgyMTYgNTAgNTApIi8+PHVzZSB4OmhyZWY9IiNwIiB0cmFuc2Zvcm09InJvdGF0ZSgyODggNTAgNTApIi8+PGFuaW1hdGVUcmFuc2Zvcm0gYXR0cmlidXRlTmFtZT0idHJhbnNmb3JtIiB0eXBlPSJyb3RhdGUiIHZhbHVlcz0iMzYwIDUwIDUwOzAgNTAgNTAiIGR1cj0iMS44cyIgcmVwZWF0Q291bnQ9ImluZGVmaW5pdGUiLz48L2c+PC9zdmc+";

            PVI.CUR.id = "imagus-cursor";
            PVI.CUR.style.setProperty("--imagus-hover-duration", `${cfg.hz.delay}ms`);

            PVI.IMG.alt = "";
            PVI.IMG.id = "imagus-img";
            PVI.IMG.addEventListener("error", PVI.content_onerror);
            PVI.IMG.addEventListener("load", PVI.content_onload);
            PVI.PREVIEW.id = "imagus-preview";
            PVI.POSTVIEW.id = "imagus-postview";
            PVI.DIV.appendChild(PVI.POSTVIEW);
            PVI.DIV.appendChild(PVI.PREVIEW);
            PVI.DIV.appendChild(PVI.IMG);

            PVI.VID.style.display = "none";
            PVI.VID.id = "imagus-videojs";
            PVI.VID.classList.add("video-js");
            PVI.DIV.appendChild(PVI.VID);

            if (cfg.hz.hideIdleCursor >= 50) {
                PVI.DIV.cursor_hide = function () {
                    PVI.CNT.style.cursor = "none";
                    PVI.setCursorHint(false);
                    PVI.timers.cursor_hide = null;
                };
                PVI.DIV.addEventListener("mousemove", function (e) {
                    if (!PVI.CNT.contains(e.target) || (PVI.isVideo() && PVI.VIDEOJS.clientHeight - 35 < (e.offsetY || e.layerY || 0))) {
                        clearTimeout(PVI.timers.cursor_hide);
                        return;
                    }
                    if (PVI.timers.cursor_hide) clearTimeout(PVI.timers.cursor_hide);
                    PVI.CNT.style.cursor = "";
                    PVI.timers.cursor_hide = setTimeout(PVI.DIV.cursor_hide, cfg.hz.hideIdleCursor);
                });
                PVI.DIV.addEventListener(
                    "mouseout",
                    function (e) {
                        if (e.target !== PVI.CNT) return;
                        clearTimeout(PVI.timers.cursor_hide);
                        PVI.CNT.style.cursor = "";
                    },
                    false
                );
            } else if (cfg.hz.hideIdleCursor >= 0) PVI.IMG.style.cursor = "none";

            PVI.DIV.addEventListener("dragstart", e => pdsp(e, false), true);
            PVI.ROOT.addEventListener("fullscreenchange", e => {
                PVI.DIV.classList.toggle("fs", doc.fullscreenElement === PVI.ROOT);
                computeStyles();
                PVI.resize(PVI.resizeMode || false);
            });

            let docEl = PVI.ROOT.shadowRoot;
            docEl.appendChild(PVI.LDR);
            docEl.appendChild(PVI.DIV);
            docEl.appendChild(PVI.CUR);

            injectCss("content/styles.css")
            .then(() => {
                injectCss("", cfg.hz.customCss);
                computeStyles();
                PVI.createCAP();
                PVI.ROOT.style.display = "";
            })
            .catch(e => console.error(e));

            if (doc.querySelector("embed, object")) {
                PVI.DIV.insertBefore(doc.createElement("iframe"), PVI.DIV.firstElementChild);
                PVI.DIV.firstChild.style.cssText = "z-index: -1; width: 100%; height: 100%; position: absolute; left: 0; top: 0; border: 0";
            }

            // mark over the hovered object
            PVI.HVR.id = "imagus-hover";
            PVI.HVR.style.cssText = `display: none;`;
            docEl.appendChild(PVI.HVR);

            // gallery container
            PVI.GLR.id = 'imagus-gallery';
            PVI.GLR.style.display = 'none';
            PVI.DIV.appendChild(PVI.GLR);
            PVI.GLR.addEventListener('mousedown', pdsp, true);
            PVI.GLR.addEventListener('click', PVI.galleryClick, true);

            // create popup toolbar
            const BUTTONS = {
                "X": { tag: "button", attrs: { "data-action": "hide", title: _("HIDE_TOOLBAR") }, nodes: [
                    { tag: "span", attrs: { class: "icon-menu" } },
                    { tag: "span", attrs: { class: "icon-close" } },
                ]},
                "S": { tag: "button", attrs: { class: "icon-download", "data-action": "download", title: _("SAVE") } },
                "O": { tag: "button", attrs: { class: "icon-open", "data-action": "open", title: _("OPEN_IN_NEW_TAB") } },
                "C": { tag: "button", attrs: { class: "icon-copy", "data-action": "copy", title: _("COPY_URL") } },
                "T": { tag: "button", attrs: { class: "icon-copy-caption", "data-action": "copy_caption", title: _("COPY_CAPTION") } },
                "I": { tag: "button", attrs: { class: "icon-copy-image", "data-action": "copy_image", title: _("COPY_IMG") } },
                "G": { tag: "button", attrs: { class: "icon-gallery", "data-action": "gallery", title: _("GALLERY") } },
                "#": { tag: "button", attrs: { class: "icon-goto", "data-action": "goto", title: _("GOTO_SEARCH") } },
                "R": { tag: "button", attrs: { class: "icon-rotate", "data-action": "rotate", title: _("ROTATE_RIGHT") } },
                "F": { tag: "button", attrs: { class: "icon-fullscreen", "data-action": "fullscreen", title: _("FULLSCREEN") } },
                "P": { tag: "button", attrs: { class: "icon-preferences", "data-action": "preferences", title: _("PREFERENCES") } },
            };
            const btns = cfg.hz.toolbarButtons.toUpperCase().split("").map(b => BUTTONS[b] || null).filter(Boolean);
            buildNodes(PVI.DIV, [{
                tag: "div",
                attrs: { id: "imagus-toolbar", "data-mode": cfg.hz.toolbar },
                nodes: btns,
            }]);
            PVI.TBAR = PVI.DIV.querySelector("#imagus-toolbar");
            PVI.TBAR.addEventListener("click", PVI.tbarClick);
            PVI.TBAR.addEventListener("mousedown", PVI.tbarClick);

            // append message container
            PVI.MSG.id = "imagus-message-area";
            docEl.appendChild(PVI.MSG);

            // a copy of the caption's album index, kept in the window while a full-zoomed image
            // carries the original out of it
            PVI.floatingAlbumIndex = doc.createElement("div");
            PVI.floatingAlbumIndex.id = "imagus-album-index";
            PVI.floatingAlbumIndex.appendChild(doc.createElement("b"));
            PVI.floatingAlbumIndex.IMGS_ = PVI.floatingAlbumIndex.IMGS_c = true;
            docEl.appendChild(PVI.floatingAlbumIndex);

            if (!PVI.iFrame) PVI.reset();
        },

        showMsg: function(text) {
            if (PVI.iFrame) {
                chrome.runtime.sendMessage({ cmd: "from_frame", message: text });
                return;
            }
            if (!PVI.MSG) return;
            const msg = doc.createElement("p");
            msg.classList.add("imagus-message");
            msg.textContent = text;
            PVI.MSG.appendChild(msg);
            setTimeout(() => msg.remove(), 10_000);
        },

        openVideojs: async function(src) {
            // if called multiple times while Videojs still loading then only the newest `src` will be opened
            PVI.onVideojsReady = () => {
                PVI.onVideojsReady = null;
                PVI.CNT = PVI.VIDEOJS;
                PVI.VIDEOJS.IMGS_src = src;
                PVI.PLAYER.src({
                    src: src.split('#')[0],
                    type: /(#mp4|\.(f4v|mka|mp4)($|\?))/i.test(src) ? 'video/mp4' :
                        /(#mp3|\.(wav))$/i.test(src) ? 'audio/mp3' :
                        undefined
                });
            };

            if (PVI.VIDEOJS) {
                PVI.onVideojsReady?.();
                return;
            }

            if (PVI.videojsLoading) {
                return;
            }
            PVI.videojsLoading = true;

            PVI.VID.style.display = "";
            injectCss("lib/videojs_mod.css");
            await injectJs("lib/videojs_mod.js");
            const playerOptions = {
                autoplay: cfg.hz.autoplay ? "any" : false,
                muted: false,
                controls: cfg.hz.hideControlsDelay >= 0,
                experimentalSvgIcons: true,
                liveui: true,
                playbackRates: [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2],
                loop: cfg.hz.mediaLoop === "always" || cfg.hz.mediaLoop === "default",
                preload: "auto",
                inactivityTimeout: cfg.hz.hideControlsDelay,
                plugins: {},
                // volume slider orientation, set by the "Volume control orientation" option
                controlBar: {
                    volumePanel: {
                        inline: cfg.hz.mediaVolOrient === "horizontal"
                    }
                },
                html5: {
                    vhs: {
                        // VideoJs will select an optimal quality for the given dimensions
                        bandwidth: 100 * 1024 * 1024, // 100 Mbps
                        useDevicePixelRatio: true,
                        overrideNative: true,
                        enableLowInitialPlaylist: false,
                        useNetworkInformationApi: false,
                    },
                    nativeAudioTracks: false,
                    nativeVideoTracks: false,
                },
            };

            // videojs.log.level('all');
            videojs.log.history.disable();
            videojs(PVI.VID, playerOptions, () => {
                PVI.VIDEOJS = PVI.VID.parentElement;
                PVI.PLAYER = videojs.getPlayer(PVI.VID) || PVI.VIDEOJS.player;
                PVI.setPlayerSize(400, 300);
                const qLevels = PVI.PLAYER.qualityLevels();
                const mqSelector = PVI.PLAYER.maxQualitySelector({
                    autoLabel: "Auto ",
                    disableAuto: true,
                    displayMode: 1,
                    defaultQuality: 0,
                    filterDuplicateHeights: false,
                    filterDuplicates: false,
                    showBitrates: true
                });

                const setSize = (width, height) => {
                    if (!PVI.PLAYER.isFullscreen() && width && height) {
                        PVI.setPlayerSize(width, height);
                    }
                }

                PVI.PLAYER.on("loadstart", () => {
                    PVI.show(true);
                    PVI.PLAYER.muted(false);
                });

                PVI.PLAYER.on("loadedmetadata", e => {
                    // select original audio
                    for (let aud of PVI.PLAYER.audioTracks()?.tracks_ || []) {
                        if (aud?.id?.toLowerCase().includes("original")) {
                            aud.enabled = true;
                            break;
                        }
                    }

                    if (cfg.hz.mediaLoop === "default") {
                        PVI.PLAYER.loop(PVI.PLAYER.duration() < 60);
                    }

                    const vid =
                        PVI.TRG?.IMGS_MEDIA?.nodeName === "VIDEO" ? PVI.TRG.IMGS_MEDIA :
                        PVI.TRG?.nodeName === "VIDEO" ? PVI.TRG : null;
                    if (vid) {
                        // pause the hovered video if it is not muted
                        if (!(vid.attributes?.muted || vid.muted || vid.volume === 0)) {
                            vid.pause();
                        }
                        const totalTime = vid.duration || 0;
                        let curTime = vid.currentTime || 0;
                        curTime = curTime < totalTime * 0.9 ? curTime : 0;
                        PVI.PLAYER.currentTime(curTime);
                    }

                    PVI.content_onready(e);
                    PVI.updateCaption(e);

                    PVI.PLAYER._isAudio = PVI.PLAYER.videoHeight() === 0;
                    PVI.PLAYER.audioPosterMode(PVI.PLAYER._isAudio);
                    PVI.PLAYER.poster(!PVI.PLAYER._isAudio ? "" :
                        `data:image/svg+xml;base64,PHN2ZyB2aWV3Qm94PSIwIDAgMTAwIDc1IiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjxyZWN0IHdpZHRoPSIxMDAiIGhlaWdodD0iNzUiIGZpbGw9IiNmZmYiLz48cGF0aCBkPSJtMjkuNzYgMThoMi41MTg2djAuODE1MDNjNi4zMDI1IDEuMzkzOCA3LjAyMjcgNC4zMzExIDMuMzY4OSA4LjkzNzggMC4zODY1My00LjU3OTEtMC4wODk1MS01LjU1OTUtMy4zNjg5LTUuNzcyMnYxMS41NzZhMS40NzI5IDEuNDI1MyAwIDAgMSAwIDAuMTg1MDZjMCAxLjUwNDEtMS42Mjc1IDIuOTk2My0zLjY0MTYgMy4zMzQ5cy0zLjYzNzUtMC42MTAyOS0zLjYzNzUtMi4xMTgzYzAtMi4wNTE0IDIuOTEzMi0zLjgzNSA0Ljc2MDUtMy4yMDV6bTM3LjE0OCAwaDIuNTE4NnYwLjgxNTAzYzYuMjk4NSAxLjM5MzggNy4wMTg2IDQuMzMxMSAzLjM2NDkgOC45Mzc4IDAuNDA2ODgtNC41NzkxLTAuMDg5NTEtNS41NTk1LTMuMzY0OS01Ljc3MjJ2MTEuNTc2IDAuMTg1MDZjMCAxLjUwNDEtMS42Mjc1IDIuOTk2My0zLjY2MTkgMy4zMzQ5LTIuMDM0NCAwLjMzODYxLTMuNjYxOS0wLjYxMDI5LTMuNjYxOS0yLjExODMgMC0yLjA1MTQgMi45MTMyLTMuODM1IDQuNzYwNS0zLjIwNXYtMTMuNzUzem0tMTMuMjE5IDI3LjAyNmE0LjU4MTQgNC40MzM1IDAgMCAxIDEuODMwOSAwLjAzMTV2LTEyLjQzOGwtMTMuNjAyIDMuNzc1OXEwIDcuMzQ3MSAwIDE0LjY4NmMwIDIuMjkxNS0yLjYxMjIgMy45NjEtNC43MDc2IDQuMzMxMS0yLjU5OTkgMC40MzMxMS00LjcxMTYtMC43ODc0Ny00LjcxMTYtMi43NTYyczIuMTIzOS0zLjg3NDQgNC43MDc2LTQuMzA3NWE1LjI4OTQgNS4xMTg2IDAgMCAxIDIuNjQwNiAwLjE2NTM3di0xNy43ODFsMTcuNzE1LTMuOTAxOXYyMC4wMzNjMC4xOTUzIDIuMTI2Mi0yLjAzNDQgMy43MzY2LTMuODg5NyA0LjA0NzYtMi4xNzI3IDAuMzYyMjQtMy45MzA0LTAuNjYxNDgtMy45MzA0LTIuMjg3NiAwLTEuNjI2MSAxLjc1NzctMy4yMzY1IDMuOTMwNC0zLjU5ODd6Ii8+PC9zdmc+`,
                    );
                    const controlsTimeout = PVI.PLAYER._isAudio ? 0 : cfg.hz.hideControlsDelay;
                    PVI.PLAYER.controls(PVI.PLAYER._isAudio || cfg.hz.hideControlsDelay >= 0);
                    PVI.PLAYER.options({
                        inactivityTimeout: controlsTimeout,
                    });
                    PVI.PLAYER.cache_.inactivityTimeout = controlsTimeout;
                    PVI.PLAYER.userActive(false);
                });

                PVI.PLAYER.on("error", PVI.content_onerror);

                qLevels.on("change", () => {
                    const level = qLevels[qLevels.selectedIndex];
                    setSize(level.width, level.height);
                });

                PVI.PLAYER.on("playing", () => {
                    PVI.PLAYER.controls(PVI.PLAYER._isAudio || cfg.hz.hideControlsDelay >= 0);
                    PVI.PLAYER.options({
                        inactivityTimeout: PVI.PLAYER._isAudio ? 0 : cfg.hz.hideControlsDelay,
                    });
                    PVI.PLAYER.userActive(true);
                });

                PVI.PLAYER.on("pause", () => {
                    PVI.PLAYER.controls(true);
                });

                PVI.PLAYER.on("resize", () => {
                    const vWidth = PVI.PLAYER.videoWidth();
                    const vHeight = PVI.PLAYER.videoHeight();
                    PVI.PLAYER.width(vWidth);
                    PVI.PLAYER.height(vHeight);
                    setSize(vWidth, vHeight);
                });
                PVI.PLAYER.on("fullscreenchange", () => {
                    if (!mqSelector.selectedIndexPrevious) {
                        mqSelector.selectedIndexPrevious = mqSelector.selectedIndex;
                        mqSelector.options.disableAuto = false;
                        mqSelector.changeLevel(-1); // auto
                    } else {
                        mqSelector.changeLevel(mqSelector.selectedIndexPrevious);
                        delete mqSelector.selectedIndexPrevious;
                    }
                });
                PVI.PLAYER.on("timeupdate", PVI.updateCaption);

                PVI.PLAYER.volume(cfg.hz.mediaVolume / 100);

                PVI.videojsLoading = false;
                PVI.onVideojsReady?.();
            });
        },

        setPlayerSize: function(width, height) {
            PVI.setPlayerNaturalSize(width || PVI.PLAYER.videoWidth(), height || PVI.PLAYER.videoHeight());
            PVI.onWinResize();
        },

        // Gives the player the video's size for layout, turned with the video, so the pop-up takes
        // the shape of the picture as shown.  Without a size, it reuses the last one.
        setPlayerNaturalSize: function (width, height) {
            if (width && height) PVI.VIDEOJS.videoSize = [width, height];
            const [videoWidth, videoHeight] = PVI.VIDEOJS.videoSize ?? [PVI.VIDEOJS.naturalWidth, PVI.VIDEOJS.naturalHeight];
            const isQuarterTurn = PVI.DIV.curdeg % 180 !== 0;
            PVI.VIDEOJS.naturalWidth = isQuarterTurn ? videoHeight : videoWidth;
            PVI.VIDEOJS.naturalHeight = isQuarterTurn ? videoWidth : videoHeight;
        },

        // How far the pop-up itself is turned: a video turns inside its player instead.
        popupRotation: function () {
            return PVI.VIDEOJS && PVI.CNT === PVI.VIDEOJS ? 0 : PVI.DIV.curdeg;
        },

        createCAP: function () {
            if (PVI.CAP) return;
            PVI.CAP = doc.createElement("div");
            PVI.CAP.id = "imagus-caption";
            buildNodes(PVI.CAP, [
                { tag: "b", attrs: { style: "display: none;" } },
                { tag: "b", attrs: { style: `display: ${cfg.hz.capWH ? "inline-block" : "none"}` } },
                { tag: "b", attrs: { class: "time", style: "display: none;" } },
                { tag: "b", attrs: { class: "side" } },
                { tag: "span", attrs: { style: "color: inherit; display: " + (cfg.hz.capText ? "inline-block" : "none") } },
            ]);
            PVI.CAP_TIME = PVI.CAP.children[2];
            var e = PVI.CAP.firstElementChild;
            do {
                e.IMGS_ = e.IMGS_c = true;
            } while ((e = e.nextElementSibling));
            PVI.CAP.IMGS_ = PVI.CAP.IMGS_c = true;
            PVI.create();
            e = cfg.hz.capStyle;
            PVI.palette.wh_fg = e ? "rgb(100, 0, 0)" : "rgb(204, 238, 255)";
            PVI.palette.wh_fg_hd = e ? "rgb(255, 0, 0)" : "rgb(120, 210, 255)";
            PVI.CAP.style.cssText = `white-space: ${cfg.hz.capWrapByDef ? "pre-line" : "nowrap"};`;
            e = cfg.hz.capPos ? "bottom" : "top";
            const capShift = cfg.hz.capOver ? 0 : -18;
            PVI.CAP.overhead = Math.max(capShift, Math.min(0, PVI.DBOX[e[0] + "p"] + capShift));
            // the style sheet applies it to the top or the bottom, and a turned pop-up sets its own
            PVI.CAP.style.setProperty("--imagus-caption-offset", PVI.CAP.overhead + "px");
            PVI.CAP.overhead = Math.max(0, -PVI.CAP.overhead - PVI.DBOX[e[0] + "bm"]);

            PVI.CAP.classList.toggle("bottom", cfg.hz.capPos === 1);
            PVI.CAP.classList.toggle("outside", !cfg.hz.capOver);
            PVI.CAP.classList.toggle("light", cfg.hz.capStyle === 1);
            PVI.DIV.appendChild(PVI.CAP);
        },

        prepareCaption: function (trg, caption) {
            if (caption && typeof caption === "string") {
                if (caption.includes("<")) {
                    caption = caption.replace(/<[^>]+>/g, "");
                }
                if (caption.includes("&")) {
                    PVI.domParser = PVI.domParser || new win.DOMParser();
                    caption = PVI.domParser.parseFromString(caption, "text/html").body.textContent || "";
                }
                trg.IMGS_caption = caption.trim().replace(/[\n\r]+/g, " ");
            } else trg.IMGS_caption = "";
        },

        getCapHeight() {
            return PVI.CAP?.overhead &&
                   !PVI.popupRotation() &&
                   PVI.CAP.state !== 0 &&
                   (PVI.CAP.state === 2 || (PVI.TRG?.IMGS_caption && cfg.hz.capText) || PVI.TRG?.IMGS_album || cfg.hz.capWH)
                       ? PVI.CAP.overhead
                       : 0;
        },

        flash_caption: function () {
            PVI.timers.pileflicker = 0;
            PVI.timers.pile_flash = setInterval(PVI.flick_caption, 150);
        },

        flick_caption: function () {
            if (PVI.timers.pileflicker++ >= cfg.hz.capFlashCount * 2) {
                PVI.timers.pileflicker = null;
                clearInterval(PVI.timers.pile_flash);
                return;
            }
            var s = PVI.CAP.firstChild.style;
            s.backgroundColor = s.backgroundColor === PVI.palette.pile_bg ? "red" : PVI.palette.pile_bg;
        },

        updateCaption: function (e, width, height) {
            var c = PVI.CAP,
                h;
            if (!c || c.state === 0 || !PVI.TRG) return;

            if (e?.type === "timeupdate" || e?.type === "loadedmetadata") {
                // display video remaining time
                if (PVI.PLAYER.duration()) {
                    let remain = Math.floor(PVI.PLAYER.duration() - PVI.PLAYER.currentTime());
                    if (Number.isFinite(remain) && (PVI.PLAYER._remain !== remain || e.type === "loadedmetadata")) {
                        PVI.PLAYER._remain = remain;
                        const text = `[-${Math.floor(remain / 60)}:${('0' + (remain % 60)).slice(-2)}]`;
                        PVI.CAP_TIME.textContent = text;
                        PVI.CAP_TIME.style.display = "inline-block";
                    }
                }
                return;
            }

            if (PVI.TRG?.IMGS_album)
                if (c.firstChild.style.display === "none" && (h = PVI.stack[PVI.TRG.IMGS_album]) && h[2]) {
                    h = c.firstChild.style;
                    h.color = PVI.palette.pile_fg;
                    h.backgroundColor = PVI.palette.pile_bg;
                    h.display = "inline-block";
                    if (cfg.hz.capFlashCount) {
                        if (cfg.hz.capFlashCount > 5) cfg.hz.capFlashCount = 5;
                        clearTimeout(PVI.timers.pile_flash);
                        PVI.timers.pile_flash = setTimeout(PVI.flash_caption, PVI.anim.maxDelay);
                    }
                }
            if (PVI.CNT !== PVI.IFR) {
                h = c.children[1];
                if (cfg.hz.capWH || c.state === 2) {
                    h.style.display = "inline-block";
                    h.style.color = PVI.palette[PVI.TRG.IMGS_HD === false ? "wh_fg_hd" : "wh_fg"];
                    // a turned video's player takes the turned shape, but the caption gives the video's own size
                    const size = PVI.TRG.IMGS_SVG ? PVI.stack[PVI.IMG.src] : PVI.CNT === PVI.VIDEOJS && PVI.VIDEOJS.videoSize || [PVI.CNT.naturalWidth, PVI.CNT.naturalHeight];
                    h.textContent = size.join("×");
                    const scale = Math.round((height || PVI.CNT.offsetHeight) / PVI.CNT.naturalHeight * 100);
                    if (scale !== 100 && Number.isFinite(scale) && PVI.galleryState < 2) {
                        h.textContent += ` (${scale}%)`;
                    }
                } else h.style.display = "none";
            }

            h = c.lastChild;
            if (cfg.hz.capText || c.state === 2) {
                h.textContent = PVI.TRG.IMGS_caption || "";
                h.style.display = "inline";
            } else h.style.display = "none";
            c.style.display = "block";
        },

        // Overlays that come and go with the video controls show while the user is active, and hide
        // once the controls' hiding time passes without input.  Meanwhile, the pop-up's host carries
        // the "imagus-idle" class, so an overlay needs only a style rule to follow along.  At 0, the
        // user never goes idle, and at -1, always is.  Opening a pop-up counts as activity, as
        // starting a video does for its controls.
        noteUserActivity: function () {
            if (PVI.iFrame || !PVI.ROOT || PVI.state < 3) return;
            const hideDelay = cfg.hz.hideControlsDelay;
            lastUserActivityTime = performance.now();
            PVI.ROOT.classList.toggle("imagus-idle", hideDelay < 0);
            if (hideDelay < 0) return;
            if (hideDelay > 0) userIdleTimer ??= setTimeout(PVI.markUserIdle, hideDelay);
            // the floating album index follows the pop-up every frame while the user is active
            if (PVI.TRG?.IMGS_album) floatingAlbumIndexFrame ??= win.requestAnimationFrame(PVI.placeFloatingAlbumIndex);
        },

        markUserIdle: function () {
            userIdleTimer = null;
            const hideDelay = cfg.hz.hideControlsDelay;
            if (hideDelay === 0) return;
            const timeLeft = lastUserActivityTime + hideDelay - performance.now();
            if (timeLeft > 0) {
                userIdleTimer = setTimeout(PVI.markUserIdle, timeLeft);
                return;
            }
            PVI.ROOT?.classList.add("imagus-idle");
        },

        // The caption's album index pans out of the window with a full-zoomed image, so a copy of it
        // stays at the nearest edge of the window while the original is out of sight.  This runs
        // every frame while the user is active, and for at least a second after their last input,
        // since the pop-up can keep gliding after whatever moved it.
        placeFloatingAlbumIndex: function () {
            floatingAlbumIndexFrame = null;
            const floatingIndex = PVI.floatingAlbumIndex;
            const albumIndex = PVI.CAP?.firstChild;
            const timeSinceActivity = performance.now() - lastUserActivityTime;
            if (PVI.state > 2 && timeSinceActivity < Math.max(cfg.hz.hideControlsDelay, 1000)) {
                floatingAlbumIndexFrame = win.requestAnimationFrame(PVI.placeFloatingAlbumIndex);
            }
            const isPopupFullZoomed = PVI.state === 4 && PVI.fullZm;
            // a hidden caption, or a caption without an album index, has no client rects
            const albumIndexBox = isPopupFullZoomed && albumIndex?.getClientRects().length ? albumIndex.getBoundingClientRect() : null;
            const isOutOfSight = albumIndexBox !== null && (
                albumIndexBox.left < 0 || albumIndexBox.top < 0 || albumIndexBox.right > winW || albumIndexBox.bottom > winH
            );
            // the copy vanishes at once instead of fading out over the original
            floatingIndex.classList.toggle("shown", isOutOfSight);
            if (!isOutOfSight) return;
            const pill = floatingIndex.firstChild;
            if (pill.textContent !== albumIndex.textContent) pill.textContent = albumIndex.textContent;
            // the original's colors, including its flashing when the album opens
            pill.style.color = albumIndex.style.color;
            pill.style.backgroundColor = albumIndex.style.backgroundColor;
            floatingIndex.classList.toggle("light", PVI.CAP.classList.contains("light"));
            floatingIndex.classList.toggle("bottom", PVI.CAP.classList.contains("bottom"));
            // over the original, then pushed back into the window just far enough
            const left = albumIndexBox.left - pill.offsetLeft;
            const top = albumIndexBox.top - pill.offsetTop;
            floatingIndex.style.left = Math.max(0, Math.min(left, winW - floatingIndex.offsetWidth)) + "px";
            floatingIndex.style.top = Math.max(0, Math.min(top, winH - floatingIndex.offsetHeight)) + "px";
        },

        attrObserver: function (target, isStyle, oldValue) {
            if (isStyle) {
                var bgImage = target.style.backgroundImage;
                if (
                    (!bgImage || oldValue.indexOf(bgImage.slice(5, -2)) !== -1) &&
                    oldValue &&
                    oldValue.indexOf("opacity") === -1 &&
                    target.style.cssText.indexOf("opacity") === -1
                )
                    return;
            }
            PVI.resetNode(target);
        },

        onAttrChange: function (e) {
            if (e.attrChange !== 1) return;
            var target = e.target;
            switch (e.attrName) {
                case "style":
                    var bgImg = target.style.backgroundImage;
                    if (
                        (!bgImg || e.prevValue.indexOf(bgImg.slice(5, -2)) !== -1) &&
                        e.prevValue.indexOf("opacity") === -1 &&
                        target.style.cssText.indexOf("opacity") === -1
                    )
                        return;
                // eslint-disable-next-line no-fallthrough
                case "href":
                case "src":
                case "title":
                case "alt":
                    if (target === PVI.TRG) PVI.nodeToReset = target;
                    else PVI.resetNode(target);
            }
            e.stopPropagation();
        },

        listen_attr_changes: function (node) {
            PVI.mutObserver?.observe(node, PVI.mutObserverConf);
        },

        resetAllNodes: function () {
            const nodes = doc.querySelectorAll('*');
            nodes.forEach(function (el) {
                if (el.IMGS_c !== undefined || el.IMGS_c_resolved !== undefined) {
                    PVI.resetNode(el);
                }
                if (el.shadowRoot) PVI.resetNode(el.shadowRoot);
            });
        },

        clearNode: function (node, keepAlbum) {
            delete node.IMGS_c;
            delete node.IMGS_c_resolved;
            delete node.IMGS_thumb;
            delete node.IMGS_thumb_ok;
            delete node.IMGS_SVG;
            delete node.IMGS_HD;
            delete node.IMGS_HD_stack;
            delete node.IMGS_fallback_zoom;
            delete node.IMGS_ext;
            if (!keepAlbum) delete node.IMGS_album;
        },

        resetNode: function (node, keepAlbum) {
            PVI.clearNode(node, keepAlbum);

            const children = node.querySelectorAll('*');
            for (let i = 0; i < children.length; i++) {
                const el = children[i];
                if (el.IMGS_c !== undefined || el.IMGS_c_resolved !== undefined) {
                    PVI.clearNode(el);
                }
                if (el.shadowRoot) PVI.resetNode(el.shadowRoot);
            }
        },

        getImages: function (el) {
            var imgs, p;
            var isHTMLElement = el && el instanceof win.HTMLElement;
            if (isHTMLElement)
                if (el.childElementCount > 0 && el.childElementCount < 3) {
                    imgs = el.firstElementChild;
                    if (imgs.childElementCount && imgs.childElementCount < 4)
                        if (imgs.firstElementChild.localName === "img") imgs = imgs.firstElementChild;
                        else if (imgs.lastElementChild.localName === "img") imgs = imgs.lastElementChild;
                    if (imgs.src && !/\S/.test(el.textContent) && el.offsetWidth - imgs.offsetWidth < 25 && el.offsetHeight - imgs.offsetHeight < 25) el = imgs;
                } else if (
                    !el.childElementCount &&
                    el.parentNode.childElementCount <= 5 &&
                    (el.localName === "img"
                        ? el.src.lastIndexOf("data:", 0) === 0 || el.naturalWidth < 3 || el.naturalHeight < 3 || el.style.opacity === "0"
                        : !/\S/.test(el.textContent)) &&
                    !PVI.getBgUrl(el.style.backgroundImage)
                ) {
                    p = el.previousElementSibling;
                    [p && p.previousElementSibling, p, el.nextElementSibling].some(function (sib) {
                        if (
                            sib &&
                            sib.localName === "img" &&
                            sib.offsetParent === el.offsetParent &&
                            Math.abs(sib.offsetLeft - el.offsetLeft) <= 10 &&
                            Math.abs(sib.offsetTop - el.offsetTop) <= 10 &&
                            Math.abs(sib.clientWidth - el.clientWidth) <= 30 &&
                            Math.abs(sib.clientHeight - el.clientHeight) <= 30
                        ) {
                            el = sib;
                            return true;
                        }
                    });
                }
            if (el.clientWidth > topWinW * 0.8 && el.clientHeight > topWinH * 0.8) return null;
            imgs = { imgSRC_o: el.currentSrc || el.src || el.data || null };
            if (!imgs.imgSRC_o && el.localName === "image") {
                imgs.imgSRC_o = el.getAttributeNS("http://www.w3.org/1999/xlink", "href");
                if (imgs.imgSRC_o) imgs.imgSRC_o = PVI.normalizeURL(imgs.imgSRC_o);
                else delete imgs.imgSRC_o;
            }
            if (imgs.imgSRC_o) {
                if (!isHTMLElement) imgs.imgSRC_o = PVI.normalizeURL(imgs.imgSRC_o);
                else if ((el.naturalWidth > 0 && el.naturalWidth < 3) || (el.naturalHeight > 0 && el.naturalHeight < 3)) imgs.imgSRC_o = null;
                if (imgs.imgSRC_o) imgs.imgSRC = imgs.imgSRC_o.replace(PVI.rgxHTTPs, "");
            }
            if (!isHTMLElement) return imgs.imgSRC ? imgs : null;
            imgs.imgBG_o = PVI.getBgUrl(el.style.backgroundImage);
            if (!imgs.imgBG_o && el.parentNode) {
                p = el.parentNode;
                const bgUrl = PVI.getBgUrl(p.style?.backgroundImage);
                if (p.offsetParent === el.offsetParent && bgUrl &&
                    Math.abs(p.offsetLeft - el.offsetLeft) <= 10 &&
                    Math.abs(p.offsetTop - el.offsetTop) <= 10 &&
                    Math.abs(p.clientWidth - el.clientWidth) <= 30 &&
                    Math.abs(p.clientHeight - el.clientHeight) <= 30
                ) {
                    imgs.imgBG_o = bgUrl;
                }
            }
            if (!imgs.imgBG_o) return imgs.imgSRC ? imgs : null;
            imgs.imgBG_o = imgs.imgBG_o.match(/\burl\(([^'")][^)]*|"[^"\\]+(?:\\.[^"\\]*)*|'[^'\\]+(?:\\.[^'\\]*)*)(?=['"]?\))/g);
            if (!imgs.imgBG_o || imgs.imgBG_o.length !== 1) return imgs.imgSRC ? imgs : null;
            el = imgs.imgBG_o[0];
            imgs.imgBG_o = PVI.normalizeURL(el.slice(/'|"/.test(el[4]) ? 5 : 4));
            imgs.imgBG = imgs.imgBG_o.replace(PVI.rgxHTTPs, "");
            return imgs;
        },

        _replace: function (rule, addr, http, param, to, trg) {
            var ret, i;
            if (typeof to === "function") PVI.node = trg;
            var r = to ? addr.replace(rule[param], to) : addr;
            if (typeof to === "function") {
                if (r === "") return 2;
                else if (r === "null") return null;
                if (r.indexOf("\n", 7) > -1) {
                    var prefixSuffix = addr.replace(rule[param], "\r").split("\r");
                    r = r.trim().split(/[\n\r]+/g);
                    ret = [];
                    for (i = 0; i < r.length; ++i) {
                        if (i > 0) r[i] = prefixSuffix[0] + r[i];
                        if (i !== r.length - 1) r[i] += prefixSuffix[1];
                        r[i] = PVI._replace(rule, r[i], http, param, "", trg);
                        if (Array.isArray(r[i])) ret = ret.concat(r[i]);
                        else ret.push(r[i]);
                    }
                    return ret.length > 1 ? ret : ret[0];
                }
            }
            if (rule.dc && ((param === "link" && rule.dc !== 2) || (param === "img" && rule.dc > 1))) r = decodeURIComponent(decodeURIComponent(r));
            if (to[0] === "#" && r[0] !== "#") r = "#" + r.replace("#", "");
            r = PVI.httpPrepend(r, http);
            ret = r.indexOf("#", 1);
            if (ret > 1 && (ret = [ret, r.indexOf("#", ret + 1)])[1] > 1) {
                ret = r.slice(ret[0], ret[1] + 1);
                r = r.split(ret).join("#");
                ret = ret.slice(1, -1).split(/ |%20/);
            } else ret = false;
            if (ret) {
                if (r[0] === "#") {
                    r = r.slice(1);
                    addr = "#";
                } else addr = "";
                for (i = 0; i < ret.length; ++i) ret[i] = addr + r.replace("#", ret[i]);
                r = ret.length > 1 ? ret : ret[0];
            }
            return r;
        },
        replace: function (rule, addr, http, param, trg) {
            var ret, i, j;
            if (PVI.toFunction(rule, "to") === false) return 1;
            if (trg.IMGS_TRG) trg = trg.IMGS_TRG;
            http = http.slice(0, http.length - addr.length);
            if (Array.isArray(rule.to)) {
                ret = [];
                for (i = 0; i < rule.to.length; ++i) {
                    j = PVI._replace(rule, addr, http, param, rule.to[i], trg);
                    if (Array.isArray(j)) ret = ret.concat(j);
                    else ret.push(j);
                }
            } else if (rule.to) ret = PVI._replace(rule, addr, http, param, rule.to, trg);
            else ret = PVI.httpPrepend(addr, http);
            return ret;
        },

        toFunction: function (rule, param, inline) {
            if (typeof rule[param] !== "function" && (inline ? /^:\s*\S/ : /^:\n\s*\S/).test(rule[param])) {
                try {
                    rule[param] = Function(
                        (cfg.hz.debugRules ? `debugger; /* ${rule.id}: ${rule.name} */\n` : "") +
                        "var $ = arguments; " +
                        (inline ? "return " : "") +
                        rule[param].slice(1)
                    ).bind(PVI);
                } catch (ex) {
                    console.error(cfg.app?.name + ": " + param + " - " + ex.message);
                    if (cfg.hz.debugRules) PVI.showMsg("❌ " + ex.message);
                    return false;
                }
            }
        },

        httpPrepend: function (url, preDomain) {
            if (preDomain) url = url.replace(/^(?!#?(?:https?:|\/\/|data:)|$)(#?)/, "$1" + preDomain);
            if (url[1] === "/")
                if (url[0] === "/") url = PVI.pageProtocol + url;
                else if (url[0] === "#" && url[2] === "/") url = "#" + PVI.pageProtocol + url.slice(1);
            return url;
        },

        normalizeURL: function (url) {
            if (url[1] === "/" && url[0] === "/") url = PVI.pageProtocol + url;
            PVI.HLP.href = url;
            return PVI.HLP.href;
        },

        getBgUrl: function(str) {
            return /.*(url\(['"]?([^)]*?)['"]?\))/.exec(str)?.[1];
        },

        resolve: function (URL, rule, trg, nowait) {
            if (!trg || trg.IMGS_c) return false;
            if (trg.IMGS_c_resolved && typeof trg.IMGS_c_resolved.URL !== "string") return false;
            URL = URL.replace(rgxHash, "");
            if (PVI.stack[URL]) {
                trg.IMGS_album = URL;
                URL = PVI.stack[URL];
                return URL[URL[0]][0];
            }
            var params, i;
            if (rule.rule) {
                params = rule;
                rule = params.rule;
            } else {
                params = {};
                i = 0;
                while (i < rule.$.length) params[i] = rule.$[i++];
                params.length = rule.$.length;
                delete rule.$;
                params.rule = rule;
            }
            if (cfg.sieve[rule.id].res === 1) rule.req_res = true;
            else if (rule.skip_resolve)
                if (typeof cfg.sieve[rule.id].res === "function") {
                    params.url = [URL];
                    return PVI.onMessage({ cmd: "resolved", id: -1, m: false, return_url: true, params: params });
                } else delete rule.skip_resolve;
            if (!cfg.hz.waitHide && ((PVI.fireHide && PVI.state > 2) || PVI.state === 2 || (PVI.hideTime && Date.now() - PVI.hideTime < 200))) nowait = true;
            if (!PVI.resolve_delay) clearTimeout(PVI.timers.resolver);
            trg.IMGS_c_resolved = { URL: URL, params: params };
            PVI.timers.resolver = setTimeout(function () {
                PVI.timers.resolver = null;
                Port.send({ cmd: "resolve", url: URL, params: params, id: PVI.resolving.push(trg) - 1 });
            }, PVI.resolve_delay || (nowait ? 50 : Math.max(50, cfg.hz.delay)));
            return null;
        },

        find: function (trg, x, y, srcOnly) {
            var i = 0,
                n = trg,
                ret = false,
                URL,
                rule,
                imgs,
                use_img,
                tmp_el,
                attrModNode;
            do {
                if (n.nodeType !== undefined) {
                    if (n.nodeType !== 1 || n === doc.body) break;
                    else if (n.localName !== "a") {
                        if (i < 4) continue;
                        else n = trg;
                    }
                }
                if (!n.href && n.localName === "a") {
                    if (n.href === "") PVI.listen_attr_changes(n);
                    break;
                }
                n.href ||= "";
                if (n instanceof win.HTMLElement) {
                    if (typeof x === "number" && typeof y === "number") {
                        tmp_el = getElementsFromPoint(x, y);
                        for (i = 0; i < 5; ++i) {
                            if (!tmp_el[i] || tmp_el[i] === doc.body || /^(iframe|object|embed)$/i.test(tmp_el[i].localName)) break;

                            const src =
                                tmp_el[i].href ||
                                tmp_el[i].currentSrc ||
                                tmp_el[i].src ||
                                tmp_el[i].attributes?.src?.value ||
                                tmp_el[i].style.backgroundImage.startsWith("url(") &&
                                    tmp_el[i].style.backgroundImage.slice(4, -1).replace(/["']/g, "");
                            if (!src) continue;
                            n.href ||= src;

                            var elRect = tmp_el[i].getBoundingClientRect();
                            if (x >= elRect.left && x < elRect.right && y >= elRect.top && y < elRect.bottom) {
                                var trgRect = trg.getBoundingClientRect();
                                if (
                                    trgRect.left - 10 <= elRect.left &&
                                    trgRect.right + 10 >= elRect.right &&
                                    trgRect.top - 10 <= elRect.top &&
                                    trgRect.bottom + 10 >= elRect.bottom
                                )
                                    imgs = PVI.getImages(tmp_el[i], true);
                            }
                            if (PVI.TRG) PVI.TRG.IMGS_MEDIA = tmp_el[i];
                            break;
                        }
                    }
                    if (tmp_el) tmp_el = null;
                    attrModNode = n;
                } else {
                    if (n.getAttributeNS) {
                        tmp_el = n.getAttributeNS("http://www.w3.org/1999/xlink", "href");
                        if (!tmp_el) continue;
                        n = { href: tmp_el };
                    }
                    n.href = PVI.normalizeURL(n.href);
                }
                URL = n.href.replace(PVI.rgxHTTPs, "");
                if (imgs && (URL === imgs.imgSRC || URL === imgs.imgBG)) break;
                for (i = 0; (rule = cfg.sieve[i]); ++i) {
                    if (!(rule.link && rule.link.test(URL))) {
                        if (!rule.img) continue;
                        tmp_el = rule.img.test(URL);
                        if (tmp_el) use_img = true;
                        else continue;
                    }
                    if (rule.useimg && rule.img) {
                        if (!imgs) imgs = PVI.getImages(trg);
                        if (imgs) {
                            if (imgs.imgSRC && rule.img.test(imgs.imgSRC)) {
                                use_img = [i, false];
                                break;
                            }
                            if (imgs.imgBG) {
                                use_img = rule.img.test(imgs.imgBG);
                                if (use_img) {
                                    use_img = [i, use_img];
                                    break;
                                }
                            }
                        }
                    }

                    if (cfg.hz.debugRules) {
                        console.log(`Imagus MATCHED: Rule ${rule.id}/${rule.name}:`, { url: URL, element: trg, image: imgs?.imgSRC || imgs?.imgBG });
                    }

                    const urlToIgnore = URL || imgs?.imgSRC || imgs?.imgBG;
                    if (srcOnly) return urlToIgnore;
                    if (isUrlIgnored(urlToIgnore)) return false;

                    if (rule.res && (!tmp_el || (!rule.to && rule.url))) {
                        if (win.location.href.replace(rgxHash, "") === n.href.replace(rgxHash, "")) break;
                        if (PVI.toFunction(rule, "url", true) === false) return 1;
                        if (typeof rule.url === "function") PVI.node = trg;
                        ret = rule.url ? URL.replace(rule[tmp_el ? "img" : "link"], rule.url) : URL;
                        ret = PVI.resolve(
                            PVI.httpPrepend(ret || URL, n.href.slice(0, n.href.length - URL.length)),
                            {
                                id: i,
                                $: [n.href].concat((URL.match(rule[tmp_el ? "img" : "link"]) || []).slice(1)),
                                loop_param: tmp_el ? "img" : "link",
                                skip_resolve: ret === "",
                            },
                            trg.IMGS_TRG || trg
                        );
                    } else ret = PVI.replace(rule, URL, n.href, tmp_el ? "img" : "link", trg);
                    if (ret === 1) return 1;
                    else if (ret === 2) ret = false;
                    if (
                        typeof ret === "string" &&
                        n !== trg &&
                        /* access the attribute directly because src property could be missed in custom media elements (new reddit for example)
                        trg.hasAttribute("src") &&
                        trg.src.replace(/^https?:\/\//, "") === ret.replace(/^#?(https?:)?\/\//, "") */
                        trg.attributes.src?.value?.replace(/^https?:\/\//, "") === ret.replace(/^#?(https?:)?\/\//, "")
                    )
                        ret = false;
                    break;
                }
                break;
            } while (++i < 5 && (n = n.parentNode));
            if (!ret && ret !== null) {
                imgs = PVI.getImages(trg) || imgs;
                if (imgs && (imgs.imgSRC || imgs.imgBG)) {
                    if (typeof use_img === "object") {
                        i = use_img[0];
                        use_img[0] = true;
                    } else {
                        i = 0;
                        use_img = [];
                    }
                    for (; (rule = cfg.sieve[i]); ++i) {
                        let mImg = "";
                        if (
                            use_img[0] ||
                            (rule.img && (
                                (imgs.imgSRC && rule.img.test(imgs.imgSRC) && (mImg = imgs.imgSRC)) ||
                                (imgs.imgBG && (use_img[1] = rule.img.test(imgs.imgBG)) && (mImg = imgs.imgBG))
                            ))
                        ) {
                            if (cfg.hz.debugRules) {
                                console.log(`Imagus MATCHED: Rule ${rule.id}/${rule.name}:`, { image: mImg, element: trg });
                            }
                            if (!use_img[1] && imgs.imgSRC) {
                                use_img = 1;
                                URL = imgs.imgSRC;
                                imgs = imgs.imgSRC_o;
                            } else {
                                use_img = 2;
                                URL = imgs.imgBG;
                                imgs = imgs.imgBG_o;
                            }
                            if (!rule.to && rule.res && rule.url) {
                                if (PVI.toFunction(rule, "url", true) === false) return 1;
                                if (typeof rule.url === "function") PVI.node = trg;
                                ret = URL.replace(rule.img, rule.url);
                                ret = PVI.resolve(
                                    PVI.httpPrepend(ret, imgs.slice(0, imgs.length - URL.length)),
                                    { id: i, $: [imgs].concat((URL.match(rule.img) || []).slice(1)), loop_param: "img", skip_resolve: ret === "" },
                                    trg.IMGS_TRG || trg
                                );
                            } else ret = PVI.replace(rule, URL, imgs, "img", trg);
                            if (ret === 1) return 1;
                            else if (ret === 2) return false;
                            if (trg.nodeType === 1) {
                                attrModNode = trg;
                                if (cfg.hz.history) trg.IMGS_nohistory = true;
                            }
                            break;
                        }
                    }
                }
            }

            const urlToIgnore = URL || ret;
            if (srcOnly) return urlToIgnore;
            if (isUrlIgnored(urlToIgnore)) return false;

            if (rule && rule.loop && typeof ret === "string" && rule.loop & (use_img ? 2 : 1)) {
                if ((trg.nodeType !== 1 && ret === trg.href) || trg.IMGS_loop_count > 5) return false;
                rule = ret;
                ret = PVI.find({ href: ret, IMGS_TRG: trg.IMGS_TRG || trg, IMGS_loop_count: 1 + (trg.IMGS_loop_count || 0) });
                if (ret) ret = Array.isArray(ret) ? ret.concat(rule) : [ret, rule];
                else if (ret !== null) ret = rule;
            }
            if (tmp_el === true) trg.IMGS_fallback_zoom = n.href;
            if (ret && (typeof ret === "string" || Array.isArray(ret))) {
                URL = /^https?:\/\//;
                URL = [
                    n && n.href && n.href.replace(URL, ""),
                    trg.nodeType === 1 && trg.src && trg.hasAttribute("src") && (trg.currentSrc || trg.src).replace(URL, ""),
                ];
                if (typeof ret === "string") ret = [ret];
                for (i = 0; i < ret.length; ++i) {
                    var url = ret[i].replace(/^#?(https?:)?\/\//, "");
                    if (URL[1] === url) {
                        if (ret[i][0] === "#") {
                            use_img = ret = false;
                            break;
                        }
                    } else if (URL[0] === url) continue;
                    if (tmp_el === true) tmp_el = 1;
                    else if (tmp_el === 1) ret.splice(i--, 1);
                }
                if (!ret.length)
                    if (trg.IMGS_fallback_zoom) {
                        ret = trg.IMGS_fallback_zoom;
                        delete trg.IMGS_fallback_zoom;
                    } else ret = false;
                else if (ret.length === 1) ret = ret[0][0] === "#" ? ret[0].slice(1) : ret[0];
            }
            if (trg.nodeType !== 1) return ret;
            imgFallbackCheck: if (trg.localName === "img" && trg.hasAttribute("src")) {
                if (ret)
                    if (ret === (trg.currentSrc || trg.src) && (!n || !n.href || n !== trg)) use_img = ret = false;
                    else if (typeof use_img === "number") use_img = 3;
                if (rgxIsSVG.test(trg.currentSrc || trg.src)) break imgFallbackCheck;
                if (trg.parentNode.localName === "picture") tmp_el = trg.parentNode.querySelectorAll("[srcset]");
                else if (trg.hasAttribute("srcset")) tmp_el = [trg];
                else tmp_el = [];
                rule = { naturalWidth: trg.naturalWidth, naturalHeight: trg.naturalHeight, src: null };
                for (i = 0; i < tmp_el.length; ++i) {
                    URL = tmp_el[i]
                        .getAttribute("srcset")
                        .trim()
                        // split with ", ", to avoid issues with URIs containing commas
                        // .split(/\s*,\s*/);
                        .split(/,\s+/);
                    var j = URL.length;
                    while (j--) {
                        var srcItem = URL[j].trim().split(/\s+/);
                        if (srcItem.length !== 2) continue;
                        var descriptor = srcItem[1].slice(-1);
                        if (descriptor === "x") srcItem[1] = trg.naturalWidth * srcItem[1].slice(0, -1);
                        else if (descriptor === "w") srcItem[1] = parseInt(srcItem[1], 10);
                        else continue;
                        if (srcItem[1] > rule.naturalWidth) {
                            rule.naturalWidth = srcItem[1];
                            PVI.HLP.href = srcItem[0];
                            rule.src = PVI.HLP.href;
                        }
                    }
                }
                if (rule.src) rule.naturalHeight *= rule.naturalWidth / trg.naturalWidth;
                if (rule.src && PVI.isEnlargeable(trg, rule)) rule = rule.src;
                else if (PVI.isEnlargeable(trg)) rule = trg.currentSrc || trg.src;
                else rule = null;
                var oParent = trg;
                i = 0;
                do {
                    if (oParent === doc.body || oParent.nodeType !== 1) break;
                    tmp_el = win.getComputedStyle(oParent);
                    if (tmp_el.position === "fixed") break;
                    if (i === 0) continue;
                    if (tmp_el.overflowY === "visible" && tmp_el.overflowX === "visible") continue;
                    switch (tmp_el.display) {
                        case "block":
                        case "inline-block":
                        case "flex":
                        case "inline-flex":
                        case "list-item":
                        case "table-caption":
                            break;
                        default:
                            continue;
                    }
                    if (rule) {
                        if (typeof rule !== "string") rule = null;
                        trg.IMGS_overflowParent = oParent;
                        break;
                    }
                    if (oParent.offsetWidth <= 32 || oParent.offsetHeight <= 32) continue;
                    if (!PVI.isEnlargeable(oParent, trg, true)) continue;
                    rule = trg.currentSrc || trg.src;
                    trg.IMGS_fallback_zoom = trg.IMGS_fallback_zoom ? [trg.IMGS_fallback_zoom, rule] : rule;
                    break;
                } while (++i < 5 && (oParent = oParent.parentNode));
                if (!rule) break imgFallbackCheck;
                attrModNode = trg;
                if (typeof ret === "object") {
                    if (trg.IMGS_fallback_zoom !== rule) trg.IMGS_fallback_zoom = trg.IMGS_fallback_zoom ? [trg.IMGS_fallback_zoom, rule] : rule;
                } else if (ret) {
                    if (ret !== rule) ret = [ret, rule];
                } else {
                    ret = rule;
                    if (cfg.hz.history) trg.IMGS_nohistory = true;
                }
            }
            if (!ret && ret !== null) {
                if (attrModNode) PVI.listen_attr_changes(attrModNode);
                return ret;
            }
            if (use_img && imgs) {
                if (use_img === 2) trg.IMGS_thumb_ok = true;
                trg.IMGS_thumb = imgs;
            } else if (use_img === 3) trg.IMGS_thumb = true;
            tmp_el = n && n.href && n.localName === 'a' ? (n.textContent || "").trim() : null;
            if (tmp_el === n.href) tmp_el = null;
            i = 0;
            n = trg;
            do {
                if (n.IMGS_caption || (n.title && (!trg.hasAttribute("src") || trg.src !== n.title))) trg.IMGS_caption = n.IMGS_caption || n.title;
                if (i === 0 && (isDisabled() || cfg.hz.actTrigger === "0")) trg.title = "";
                if (trg.IMGS_caption) break;
            } while (++i <= 5 && (n = n.parentNode) && n.nodeType === 1);
            if (!trg.IMGS_caption)
                if (trg.alt && trg.alt !== trg.src && trg.alt !== imgs) trg.IMGS_caption = trg.alt;
                else if (tmp_el /* && cfg.hz.capLinkText */) trg.IMGS_caption = tmp_el;
            if (trg.IMGS_caption)
                if (/* (!cfg.hz.capLinkText && trg.IMGS_caption === tmp_el) || */ trg.IMGS_caption === trg.href) delete trg.IMGS_caption;
                else PVI.prepareCaption(trg, trg.IMGS_caption);
            if (attrModNode) PVI.listen_attr_changes(attrModNode);
            return ret;
        },

        show: function (msg) {
            if (PVI.iFrame) {
                chrome.runtime.sendMessage({
                    cmd: "from_frame",
                    msg: msg,
                    x: PVI.x,
                    y: PVI.y,
                    x0: PVI.x0,
                    y0: PVI.y0,
                });
                return;
            }
            if (typeof msg === "string") {
                PVI.HD_cursor(true);
                PVI.BOX = PVI.LDR;
                PVI.LDR.style.backgroundColor = PVI.palette[msg];
                if (msg[0] !== "R" && PVI.state !== 3 && !PVI.fullZm) {
                    PVI.setState(3);
                    PVI.LDR_msg = msg;
                }
            }
            var box;
            if (msg) {
                if (PVI.state === 2 && cfg.hz.waitHide) return;
                viewportDimensions();
                if (PVI.state < 3 || PVI.LDR_msg) {
                    PVI.LDR_msg = null;
                    win.addEventListener("wheel", PVI.onWheel, { capture: true, passive: false });
                }
                if (msg === true) {
                    PVI.BOX = PVI.DIV;
                    PVI.LDR.classList.remove("show");
                    PVI.CNT.style.display = "block";
                    const el = (PVI.CNT === PVI.IMG ? PVI.VIDEOJS : PVI.IMG);
                    if (el) el.style.display = "none";
                    if (typeof PVI.DIV.cursor_hide === "function") PVI.DIV.cursor_hide();
                } else if (PVI.state < 4) {
                    if (PVI.anim.left || PVI.anim.top) {
                        PVI.DIV.style.left = PVI.x + "px";
                        PVI.DIV.style.top = PVI.y + "px";
                    }
                    if (PVI.anim.width || PVI.anim.height) PVI.DIV.style.width = PVI.DIV.style.height = "0";
                }
                box = PVI.BOX.style;
                if (
                    (PVI.state < 3 || PVI.BOX === PVI.LDR) &&
                    !PVI.BOX.classList.contains("show") &&
                    (((PVI.anim.left || PVI.anim.top) && PVI.BOX === PVI.DIV) || PVI.BOX === PVI.LDR)
                )
                    PVI.show(null);
                PVI.BOX.classList.add("show");
                PVI.setState(PVI.BOX === PVI.LDR ? 3 : 4);
                PVI.noteUserActivity();

                if (cfg.hz.fzDefault && !PVI.fzDefaultSuspended && PVI.state === 4) {
                    win.requestAnimationFrame(PVI.fzEnable);
                }
                PVI.DIV.classList.toggle("album", !!PVI.TRG?.IMGS_album);
                if (PVI.TRG?.title) {
                    PVI.TRG.IMGS_title = PVI.TRG.title;
                    PVI.TRG.title = "";
                }
            }
            var x = PVI.x;
            var y = PVI.y;
            var rSide = winW - x;
            var bSide = winH - y;
            var left, top, rot, w, h, ratio;

            if ((msg === undefined && PVI.state === 4) || msg === true) {
                msg = false;
                if (PVI.TRG?.IMGS_SVG) {
                    h = PVI.stack[PVI.IMG.src];
                    w = h[0];
                    h = h[1];
                } else {
                    w = PVI.CNT.naturalWidth;
                    h = PVI.CNT.naturalHeight;
                    if (!w) {
                        msg = true;
                    }
                }
            }

            if (PVI.fullZm) {
                if (!PVI.BOX) PVI.BOX = PVI.LDR;
                if (msg === false) {
                    box = PVI.DIV.style;
                    PVI.resize(PVI.resizeMode || false);
                    PVI.updateCaption();
                } else PVI.m_move();
                return;
            }

            if (msg === false) {
                rot = PVI.popupRotation() % 180 !== 0;
                if (rot) {
                    ratio = w;
                    w = h;
                    h = ratio;
                }
                if (cfg.hz.placement === 3) {
                    box = PVI.TBOX;
                    x = box.left;
                    y = box.top;
                    rSide = winW - box.right;
                    bSide = winH - box.bottom;
                }
                box = PVI.DBOX;
                ratio = w / h;
                let lrMax = Math.max(rSide, x);
                let tbMax = Math.max(bSide, y);
                let fs = cfg.hz.fullspace || cfg.hz.placement === 2,
                    cap_size = PVI.getCapHeight(),
                    wBor = box["wm"] + (rot ? box["hpb"] : box["wpb"]),
                    hBor = box["hm"] + (rot ? box["wpb"] : box["hpb"]) + cap_size,
                    wImageAreaMin = Math.min(w, (fs ? winW : lrMax) - wBor),
                    wImageWinMin = Math.min(w, winW - wBor),
                    hImageWinMin = Math.min(h, winH - hBor),
                    hImageAreaMin = Math.min(h, (fs ? winH : tbMax) - hBor);

                if (cfg.hz.scaleUp) {
                    wImageAreaMin = wImageWinMin = winW - wBor;
                    hImageAreaMin = hImageWinMin = winH - hBor;
                }

                if ((fs = wImageAreaMin / ratio) > hImageWinMin) wImageAreaMin = hImageWinMin * ratio;
                else hImageWinMin = fs;
                if ((fs = hImageAreaMin * ratio) > wImageWinMin) hImageAreaMin = wImageWinMin / ratio;
                else wImageWinMin = fs;
                if (wImageWinMin > wImageAreaMin) {
                    w = Math.floor(wImageWinMin);
                    h = Math.ceil(hImageAreaMin);
                } else {
                    w = Math.floor(wImageAreaMin);
                    h = Math.ceil(hImageWinMin);
                }

                wImageAreaMin = w + wBor;
                hImageWinMin = h + hBor;
                wImageWinMin = PVI.TRG !== PVI.HLP && cfg.hz.minPopupDistance;
                switch (cfg.hz.placement) {
                    case 1: // cursor at pop-up side
                        hImageAreaMin = lrMax < wImageAreaMin;
                        if (hImageAreaMin && cfg.hz.fullspace && (winH - hImageWinMin <= winW - wImageAreaMin || wImageAreaMin <= lrMax)) hImageAreaMin = false;
                        left = x - (hImageAreaMin ? wImageAreaMin / 2 : x < rSide ? 0 : wImageAreaMin);
                        top = y - (hImageAreaMin ? (y < bSide ? 0 : hImageWinMin) : hImageWinMin / 2);
                        break;
                    case 2: // pop-up at the center of the screen
                        left = (winW - wImageAreaMin) / 2;
                        top = (winH - hImageWinMin) / 2;
                        wImageWinMin = false;
                        break;
                    case 3: // no cover
                        left = x < rSide || (wImageAreaMin >= PVI.x && winW - PVI.x >= wImageAreaMin) ? PVI.TBOX.right : x - wImageAreaMin;
                        top = y < bSide || (hImageWinMin >= PVI.y && winH - PVI.y >= hImageWinMin) ? PVI.TBOX.bottom : y - hImageWinMin;
                        hImageAreaMin =
                            lrMax < wImageAreaMin ||
                            ((tbMax) >= hImageWinMin && winW >= wImageAreaMin && (PVI.TBOX.width >= winW / 2 || Math.abs(PVI.x - left) >= winW / 3.5));
                        if (!cfg.hz.fullspace || (hImageAreaMin ? hImageWinMin <= (tbMax) : wImageAreaMin <= lrMax)) {
                            fs = PVI.TBOX.width / PVI.TBOX.height;
                            if (hImageAreaMin) {
                                left = (PVI.TBOX.left + PVI.TBOX.right - wImageAreaMin) / 2;
                                if (fs > 10) left = x < rSide ? Math.max(left, PVI.TBOX.left) : Math.min(left, PVI.TBOX.right - wImageAreaMin);
                            } else {
                                top = (PVI.TBOX.top + PVI.TBOX.bottom - hImageWinMin) / 2;
                                if (fs < 0.1) top = y < bSide ? Math.min(top, PVI.TBOX.top) : Math.min(top, PVI.TBOX.bottom - hImageWinMin);
                            }
                        }
                        break;
                    case 4: // cursor at pop-up center
                        left = x - wImageAreaMin / 2;
                        top = y - hImageWinMin / 2;
                        wImageWinMin = false;
                        break;
                    default: // cursor at pop-up corner
                        hImageAreaMin = null;
                        left = x - (x < rSide ? Math.max(0, wImageAreaMin - rSide) : wImageAreaMin);
                        top = y - (y < bSide ? Math.max(0, hImageWinMin - bSide) : hImageWinMin);
                }
                if (wImageWinMin)
                    if (hImageAreaMin || lrMax < wImageAreaMin || winH < hImageWinMin) {
                        hImageAreaMin = 0;
                        if (wImageWinMin > hImageAreaMin) {
                            wImageWinMin -= hImageAreaMin;
                            top += y < bSide ? wImageWinMin : -wImageWinMin;
                        }
                    } else {
                        hImageAreaMin = 0;
                        if (wImageWinMin > hImageAreaMin) {
                            wImageWinMin -= hImageAreaMin;
                            left += x < rSide ? wImageWinMin : -wImageWinMin;
                        }
                    }
                left = left < 0 ? 0 : left > winW - wImageAreaMin ? winW - wImageAreaMin : left;
                top = top < 0 ? 0 : top > winH - hImageWinMin ? winH - hImageWinMin : top;
                if (cap_size && !cfg.hz.capPos) top += cap_size;
                if (rot) {
                    rot = w;
                    w = h;
                    h = rot;
                    rot = (wImageAreaMin - hImageWinMin) / 2;
                    left += rot;
                    top -= rot;
                }
                PVI.DIV.style.width = Math.floor(w) + "px";
                PVI.DIV.style.height = Math.ceil(h) + "px";
                PVI.updateCaption();
            } else {
                if (cfg.hz.placement === 1) {
                    left = cfg.hz.minPopupDistance;
                    top = PVI.wh.ldrH / 2;
                } else {
                    left = 13;
                    top = y < bSide ? -13 : PVI.wh.ldrH + 13;
                }
                left = x - (x < rSide ? -left : PVI.wh.ldrW + left);
                top = y - top;
            }
            if (left !== undefined) {
                PVI.BOX.style.left = Math.floor(left) + "px";
                PVI.BOX.style.top = Math.floor(top) + "px";
            }
            PVI.showHVR();
            PVI.setCursorHint();
        },
        album: function (idx, manual) {
            var s, i;
            if (!PVI.TRG || !PVI.TRG.IMGS_album) return;
            var album = PVI.stack[PVI.TRG.IMGS_album];
            if (!album || album.length < 2) return;
            if (!PVI.fullZm && PVI.timers.no_anim_in_album) {
                clearInterval(PVI.timers.no_anim_in_album);
                PVI.timers.no_anim_in_album = null;
                PVI.DIV.style.transition = "all 0s";
            }
            switch (typeof idx) {
                case "boolean":
                    idx = idx ? 1 : album.length - 1;
                    break;
                case "number":
                    idx = album[0] + (idx || 0);
                    break;
                default:
                    if (/^[+-]?\d+$/.test(idx)) {
                        i = parseInt(idx, 10);
                        idx = idx[0] === "+" || idx[0] === "-" ? album[0] + i : i || 1;
                    } else {
                        idx = idx.trim();
                        if (!idx) return;
                        idx = RegExp(idx, "i");
                        s = album[0];
                        i = s + 1;
                        for (i = i < album.length ? i : 1; i !== s; ++i < album.length ? 0 : (i = 1))
                            if (album[i][1] && idx.test(album[i][1])) {
                                idx = i;
                                break;
                            }
                        if (typeof idx !== "number") return;
                    }
            }
            if (cfg.hz.pileCycle) {
                s = album.length - 1;
                idx = idx % s || s;
                idx = idx < 0 ? s + idx : idx;
            } else idx = Math.max(1, Math.min(idx, album.length - 1));
            s = album[0];
            if (s === idx && manual && PVI.state > 3) return;
            album[0] = idx;
            album[idx] = PVI.parseExtensionItem(album[idx]) || album[idx];

            PVI.gallery(1);
            PVI.resetNode(PVI.TRG, true);
            PVI.CAP.style.display = "none";
            PVI.CAP_TIME.style.display = "none";
            PVI.CAP.firstChild.textContent = idx + " / " + (album.length - 1);
            PVI.prepareCaption(PVI.TRG, album[idx][1]);
            PVI.set(album[idx][0]);

            s = (s <= idx && !(s === 1 && idx === album.length - 1)) || (s === album.length - 1 && idx === 1) ? 1 : -1;
            i = 0;
            var until = cfg.hz.preload < 3 ? 1 : 3;
            while (i++ <= until) {
                if (!album[idx + i * s] || idx + i * s < 1) return;
                PVI._preload(album[idx + i * s][0]);
            }
        },

        parseExtensionItem(item) {
            if (typeof item?.[1] !== "string") return;
            const m = /<imagus-extension type="videojs" url="(.+)">.*<\/imagus-extension>(.*)/i.exec(item[1]);
            if (m) return [m[1], m[2], item[2]];
        },

        set: function (src) {
            var i, src_left, src_HD;
            if (!src) return;
            if (PVI.iFrame) {
                i = PVI.TRG;
                chrome.runtime.sendMessage({
                    cmd: "from_frame",
                        src: src,
                        thumb: i.IMGS_thumb ? [i.IMGS_thumb, i.IMGS_thumb_ok] : null,
                        album: i.IMGS_album ? { id: i.IMGS_album, list: PVI.stack[i.IMGS_album] } : null,
                        caption: i.IMGS_caption,
                        x: PVI.x,
                        y: PVI.y,
                    x0: PVI.x0,
                    y0: PVI.y0,
                        tbox: PVI.TBOX,
                });
                return;
            }
            clearInterval(PVI.timers.onReady);
            PVI.create();
            PVI.DIV.classList.remove("video1", "video2");
            if (Array.isArray(src)) {
                if (!src.length) {
                    PVI.show("R_load");
                    return;
                }
                src_left = [];
                src_HD = [];
                for (i = 0; i < src.length; ++i) {
                    if (!src[i]) continue;
                    if (src[i][0] === "#") src_HD.push(PVI.httpPrepend(src[i].slice(1)));
                    else src_left.push(PVI.httpPrepend(src[i]));
                }
                if (!src_left.length) src_left = src_HD;
                else if (src_HD.length) {
                    PVI.TRG.IMGS_HD = cfg.hz.hiRes;
                    i = cfg.hz.hiRes ? src_left : src_HD;
                    PVI.TRG.IMGS_HD_stack = i.length > 1 ? i : i[0];
                    src_left = cfg.hz.hiRes ? src_HD : src_left;
                }
                PVI.TRG.IMGS_c_resolved = src_left;
                src = src_left[0];
            } else if (src[0] === "#") src = src.slice(1);
            if (src[1] === "/") src = PVI.httpPrepend(src);
            if (typeof src === "string" && src.includes("&amp;")) src = src.replace(/&amp;/g, "&");
            if (rgxIsSVG.test(src)) PVI.TRG.IMGS_SVG = true;
            else delete PVI.TRG.IMGS_SVG;
            if (src === PVI.CNT.src) {
                PVI.checkContentRediness(src);
                return;
            }
            if (isVideoUrl(src)) {
                if (!PVI.VIDEOJS) PVI.show("load");
                PVI.openVideojs(src);
                return;
            }
            PVI.PLAYER?.pause();
            PVI.onVideojsReady = null;
            if (PVI.CNT !== PVI.IMG) {
                PVI.CNT = PVI.IMG;
            }
            PVI.PREVIEW.classList.remove("show");
            PVI.CNT.loaded = PVI.TRG.IMGS_SVG || PVI.stack[src] === 1;
            if (!PVI.TRG.IMGS_SVG && !PVI.stack[src] && cfg.hz.preload === 1) new Image().src = src;
            if (PVI.CNT.src) {
                PVI.POSTVIEW.style.backgroundImage = `url("${encodeURI(PVI.CNT.src)}")`;
                PVI.POSTVIEW.classList.add("show");
            }
            PVI.CNT.removeAttribute("src");
            if (PVI.TRG.IMGS_SVG && !PVI.stack[src]) {
                var svg = doc.createElement("img");
                svg.style.cssText = ["position: fixed", "visibility: hidden", "max-width: 500px", ""].join(" !important;");
                svg.onerror = PVI.content_onerror;
                svg.src = src;
                svg.counter = 0;
                PVI.timers.onReady = setInterval(function () {
                    if (svg.width || svg.counter++ > 300) {
                        var ratio = svg.width / svg.height;
                        clearInterval(PVI.timers.onReady);
                        doc.body.removeChild(svg);
                        if (ratio) {
                            // PVI.stack[src] = [win.screen.width, Math.round(win.screen.width / ratio)];
                            PVI.stack[src] = [svg.naturalWidth, svg.naturalHeight];
                            PVI.IMG.src = src;
                            PVI.assign_src();
                        } else PVI.show("R_load");
                        svg = null;
                    }
                }, 100);
                doc.body.appendChild(svg);
                PVI.show("load");
                return;
            }
            PVI.CNT.src = src;
            PVI.checkContentRediness(src, !src.startsWith("data:image/"));
        },
        checkContentRediness: function (src, showLoader) {
            if (PVI.CNT.naturalWidth || (PVI.TRG.IMGS_SVG && PVI.stack[src])) {
                PVI.assign_src();
                return;
            }
            if (showLoader) PVI.show("load");
            PVI.timers.onReady = setInterval(PVI.content_onready, PVI.CNT === PVI.IMG ? 100 : 300);
        },

        content_onready: function () {
            if (!PVI.CNT || !PVI.fireHide) {
                clearInterval(PVI.timers.onReady);
                if (!PVI.fireHide) PVI.reset();
                return;
            }
            if (PVI.CNT === PVI.VIDEOJS) {
                PVI.setPlayerNaturalSize(PVI.PLAYER.videoWidth() || 640, PVI.PLAYER.videoHeight() || 480);
                PVI.DIV.classList.add(PVI.PLAYER.tech_?.src().startsWith("blob:") ? "video2" : "video1");

            } else if (!PVI.IMG.naturalWidth) return;
            clearInterval(PVI.timers.onReady);
            PVI.POSTVIEW.classList.remove("show");
            // an album step can switch between an image and a video, which turn differently
            rotate(0);
            PVI.assign_src();
        },

        content_onerror: function (e) {
            clearInterval(PVI.timers.onReady);
            if (!PVI.TRG || (this !== PVI.CNT && this !== PVI.PLAYER)) return;
            PVI.POSTVIEW.classList.remove("show");
            var src_left;
            var t = PVI.TRG;
            var src_res_arr = t.IMGS_c_resolved;
            var src = typeof this.src === "function" ? this.src() : this.src;
            if (!src) return;
            this.removeAttribute("src");
            do src_left = Array.isArray(src_res_arr) ? src_res_arr.shift() : null;
            while (src_left === src);
            if (!src_res_arr || !src_res_arr.length)
                if (src_left) t.IMGS_c_resolved = src_left;
                else delete t.IMGS_c_resolved;
            if (src_left && !src_left.URL) PVI.set(src_left);
            else if (t.IMGS_HD_stack) {
                src_left = t.IMGS_HD_stack;
                delete t.IMGS_HD_stack;
                delete t.IMGS_HD;
                PVI.set(src_left);
            } else if (t.IMGS_fallback_zoom) {
                PVI.set(t.IMGS_fallback_zoom);
                delete t.IMGS_fallback_zoom;
            } else {
                if (PVI.CAP) PVI.CAP.style.display = "none";
                delete t.IMGS_c_resolved;
                if (this !== PVI.PLAYER) {
                    PVI.show("R_load");
                }
            }
            console.info(`${cfg.app?.name}: Load error > ${src}`, e);
        },

        content_onload: function (e) {
            this.loaded = true;
            if (PVI.TRG) delete PVI.TRG.IMGS_c_resolved;
            if (PVI.stack[this.src] && !(PVI.TRG || e).IMGS_SVG) PVI.stack[this.src] = 1;
            PVI.PREVIEW.classList.remove("show");
            PVI.POSTVIEW.classList.remove("show");
        },

        history: function (manual) {
            var url, i, n;
            if (!PVI.CNT || !PVI.TRG || chrome?.extension?.inIncognitoContext) return;
            if (manual) {
                cfg.hz.history = !cfg.hz.history;
                return;
            }
            manual = manual !== undefined;
            if (!manual && PVI.TRG.IMGS_nohistory) return;
            if (PVI.TRG.IMGS_album) {
                url = PVI.stack[PVI.TRG.IMGS_album] || '';
                if (!manual && (url.in_history || (url.length > 4 && url[0] === 1))) return;
                url.in_history = !url.in_history;
            }
            n = PVI.TRG;
            i = 0;
            do {
                if (n.localName !== "a") continue;
                url = n.href;
                if (url && url.baseVal) url = url.baseVal;
                break;
            } while (++i < 5 && (n = n.parentNode) && n.nodeType === 1);
            if (url) Port.send({ cmd: "history", url: url, manual: manual });
        },

        HD_cursor: function (reset) {
            if (!PVI.TRG || (!reset && (cfg.hz.capWH || PVI.TRG.IMGS_HD === undefined))) return;
            if (reset) {
                if (PVI.DIV) PVI.DIV.style.cursor = "";
                if (PVI.lastTRGStyle.cursor !== null) {
                    PVI.TRG.style.cursor = PVI.lastTRGStyle.cursor;
                    PVI.lastTRGStyle.cursor = null;
                }
            } else {
                if (PVI.lastTRGStyle.cursor === null) PVI.lastTRGStyle.cursor = PVI.TRG.style.cursor;
                PVI.DIV.style.cursor = PVI.TRG.style.cursor = "crosshair";
            }
        },

        isEnlargeable: function (img, oImg, isOverflow) {
            if (!img) return true;
            if (PVI.CNT && PVI.CNT !== PVI.IMG) return true;
            if (!oImg) oImg = img;
            var w = img.clientWidth;
            var h = img.clientHeight;
            var ow = oImg.naturalWidth;
            var oh = oImg.naturalHeight;
            if ((ow <= 64 && oh <= 64 && !isOverflow) || ow <= 1 || oh <= 1) return false;
            if (isOverflow) {
                w = img.getBoundingClientRect();
                ow = oImg.getBoundingClientRect();
                if (ow.right - 10 > w.right || ow.bottom - 10 > w.bottom || ow.left + 10 < w.left || ow.top + 10 < w.top) return true;
                return false;
            }
            if (img === oImg) {
                if (ow < 600 && oh < 600 && Math.abs(ow / 2 - (img.width || w)) < 8 && Math.abs(oh / 2 - (img.height || h)) < 8) return false;
            } else if (/^[^?#]+\.(?:gif|apng)(?:$|[?#])/.test(oImg.src)) return true;
            if ((w >= ow || h >= oh) && Math.abs(ow / oh - w / h) <= 0.2) return false;
            return (w < topWinW * 0.9 && 100 - (w * 100) / ow >= cfg.hz.zoomresized) || (h < topWinH * 0.9 && 100 - (h * 100) / oh >= cfg.hz.zoomresized);
        },

        not_enlargeable: function () {
            PVI.resetNode(PVI.TRG);
            PVI.TRG.IMGS_c = true;
            PVI.reset();
            if (!cfg.hz.markOnHovered) return;
            if (cfg.hz.markOnHovered === "cr" || cfg.hz.markOnHovered === "both") {
                PVI.lastTRGStyle.cursor = PVI.TRG.style.cursor;
                PVI.TRG.style.cursor = "not-allowed";
                return;
            }
            if (PVI.lastTRGStyle.outline === null) PVI.lastTRGStyle.outline = PVI.TRG.style.outline;
            PVI.lastScrollTRG = PVI.TRG;
            PVI.TRG.style.outline = "1px solid purple";
        },

        assign_src: function () {
            if (!PVI.TRG || PVI.switchToHiResInFZ()) return;
            if (!PVI.TRG.IMGS_SVG) {
                if (PVI.TRG !== PVI.HLP && PVI.TRG.IMGS_thumb && !PVI.isEnlargeable(PVI.TRG, PVI.IMG)) {
                    if (PVI.TRG.IMGS_HD_stack && !PVI.TRG.IMGS_HD) {
                        PVI.show("load");
                        PVI.hiResToggle();
                        return;
                    }
                    if (!PVI.TRG.IMGS_fallback_zoom) {
                        PVI.not_enlargeable();
                        return;
                    }
                    PVI.TRG.IMGS_thumb = false;
                }
                if (PVI.CNT === PVI.IMG && !PVI.IMG.loaded && PVI.TRG.IMGS_thumb !== false) {
                    var inner_thumb, w, h;
                    if (PVI.TRG.IMGS_album) {
                        const album = PVI.stack[PVI.TRG.IMGS_album] || [];
                        const thumb = album[album[0]]?.[2];
                        if (thumb && thumb !== PVI.IMG.src) {
                            PVI.TRG.IMGS_thumb = thumb;
                            PVI.TRG.IMGS_thumb_ok = true;
                        } else {
                            delete PVI.TRG.IMGS_thumb;
                            delete PVI.TRG.IMGS_thumb_ok;
                            PVI.PREVIEW.classList.remove("show");
                        }
                    } else if (typeof PVI.TRG.IMGS_thumb !== "string") {
                        PVI.TRG.IMGS_thumb = PVI.TRG?.src || PVI.TRG?.IMGS_MEDIA?.src || null;
                        if (!PVI.TRG.IMGS_thumb && PVI.TRG.childElementCount) {
                            inner_thumb = PVI.TRG.querySelector("img[src]");
                            if (inner_thumb) PVI.TRG.IMGS_thumb = inner_thumb.src;
                        }
                    }
                    if (PVI.TRG.IMGS_thumb === PVI.IMG.src) {
                        delete PVI.TRG.IMGS_thumb;
                        delete PVI.TRG.IMGS_thumb_ok;
                    } else if (PVI.TRG.IMGS_thumb) {
                        w = true;
                        if (!PVI.TRG.IMGS_thumb_ok) {
                            const thumb = inner_thumb || PVI.TRG;
                            w = thumb.naturalWidth || thumb.clientWidth;
                            h = thumb.naturalHeight || thumb.clientHeight;
                            PVI.TRG.IMGS_thumb_ok = Math.abs(PVI.IMG.naturalWidth / PVI.IMG.naturalHeight - w / h) <= 0.2;
                            w = (w < 1024 || h < 1024) && w < PVI.IMG.naturalWidth && h < PVI.IMG.naturalHeight;
                        }
                        if (w && PVI.TRG.IMGS_thumb_ok) {
                            PVI.PREVIEW.style.backgroundImage = `url("${encodeURI(PVI.TRG.IMGS_thumb)}")`;
                            PVI.PREVIEW.classList.add("show");
                        }
                        delete PVI.TRG.IMGS_thumb;
                        delete PVI.TRG.IMGS_thumb_ok;
                    }
                }
            }
            delete PVI.TRG.IMGS_c_resolved;
            PVI.TRG.IMGS_c = PVI.CNT === PVI.VIDEOJS ? PVI.VIDEOJS.IMGS_src : PVI.CNT.src;
            if (!PVI.TRG.IMGS_SVG) PVI.stack[PVI.IMG.src] = true;
            PVI.show(true);
            PVI.HD_cursor(PVI.TRG.IMGS_HD !== false);
            if (cfg.hz.history) PVI.history();
            if (!PVI.fullZm && PVI.anim.maxDelay && PVI.TRG.IMGS_album)
                PVI.timers.no_anim_in_album = setTimeout(function () {
                    PVI.DIV.style.transition = PVI.anim.css;
                }, 100);
        },

        hide: function (e) {
            PVI.HD_cursor(true);
            PVI.fireHide = false;
            if (PVI.iFrame) {
                chrome.runtime.sendMessage({ cmd: "from_frame", hide: true });
                return;
            } else win.removeEventListener("mousemove", PVI.m_move, true);
            if (PVI.state < 3 || PVI.LDR_msg || PVI.state === null) {
                if (PVI.state >= 2) PVI.reset();
                return;
            }
            if (PVI.fullZm) {
                if (!cfg.hz.waitHide) PVI.hideTime = Date.now();
                PVI.reset();
                return;
            }
            PVI.setState(2);
            PVI.LDR.classList.remove("show");
            PVI.CUR.classList.remove("show");
            PVI.DIV.classList.remove("show");
            PVI.timers.anim_end = setTimeout(PVI.reset, PVI.anim.maxDelay, null, e?.relatedTarget);
        },

        reset: function (preventImmediateHover, target, buble = true) {
            if (!PVI.DIV) return;
            if (PVI.iFrame && buble) chrome.runtime.sendMessage({ cmd: "from_frame", reset: true });
            if (PVI.state > 0) win.removeEventListener("mousemove", PVI.m_move, true);
            PVI.node = null;
            PVI.LDR_msg = null;
            win.removeEventListener("wheel", PVI.onWheel, true);
            if (doc.fullscreenElement) doc.exitFullscreen();

            if (wheelRAF) {
                cancelAnimationFrame(wheelRAF);
                wheelRAF = null;
            }
            wheelDeltaAccum = 0;
            albumDeltaAccum = 0;
            clearTimeout(albumDeltaTimer);

            if (floatingAlbumIndexFrame) {
                cancelAnimationFrame(floatingAlbumIndexFrame);
                floatingAlbumIndexFrame = null;
            }
            PVI.floatingAlbumIndex?.classList.remove("shown");

            PVI.LDR.classList.remove("show");
            PVI.CUR.classList.remove("show");
            PVI.DIV.classList.remove("show", "video1", "video2", "album", "fz", "fz1", "fz2");
            doc.documentElement.classList.remove("imagus-fz");

            if (PVI.CNT === PVI.IMG) PVI.CNT.removeAttribute("src");
            PVI.TBAR.style.display = "";
            PVI.PLAYER?.pause();
            PVI.PLAYER?.poster("");
            if (PVI.VIDEOJS) PVI.VIDEOJS.IMGS_src = undefined;
            if (PVI.anim.left || PVI.anim.top) PVI.DIV.style.left = PVI.DIV.style.top = "auto";
            if (PVI.CAP) {
                PVI.CAP.style.display = "none";
                PVI.CAP.children[0].style.display = "none";
                PVI.CAP_TIME.style.display = "none";
            }
            for (const picture of [PVI.IMG, PVI.VID]) {
                if (!picture.scale) continue;
                delete picture.scale;
                picture.style.transform = "";
            }
            if (PVI.VIDEOJS) PVI.VIDEOJS.dataset.rotate = "";
            PVI.CNT.filename = PVI.VID.filename = PVI.IMG.filename = undefined;

            PVI.DIV.curdeg = 0;
            PVI.DIV.style.transform = "";
            PVI.DIV.dataset.rotate = "";
            PVI.fzDefaultSuspended = false;
            PVI.HD_cursor(true);
            if (PVI.fullZm) {
                PVI.fullZm = false;
                PVI.hideTime = null;
                win.removeEventListener("click", PVI.fzClickAct, true);
                doc.addEventListener("wheel", PVI.onPageScroll, { capture: true, passive: true });
                doc.documentElement.addEventListener("mouseleave", PVI.m_leave);
            }
            if (preventImmediateHover) {
                PVI.lastScrollTRG = PVI.TRG;
                PVI.onPageScroll();
            }
            PVI.showHVR(false, target);
            PVI.setCursor();
            PVI.gallery(0);
            PVI.setState(1);

            if (!PVI.iFrame) {
                chrome.runtime.sendMessage({ cmd: "to_frame", reset: true });
            }
        },

        onVisibilityChange: function (e) {
            if (doc.hidden) {
                PVI.setCursorHint(false);
                if (!PVI.fullZm && PVI.fireHide) PVI.m_over({ relatedTarget: PVI.TRG });
            } else if (!PVI.fullZm) {
                releaseFreeze(e);
            }
        },
        // A lone modifier bound as a shortcut (the chord "shift", say) runs when it's tapped:
        // pressed and released with no other key, click, or wheel input in between.  That keeps it
        // working as a modifier for every other shortcut, click, and wheel action.  The activation
        // trigger can't be tapped this way, since holding it already means something.  In an
        // iframe, the tap is tracked in the frame (where its clicks and wheel input happen), and
        // only a completed tap's release is forwarded to the top frame, which runs the action.
        trackModifierTap: function (e) {
            if (e.repeat) return;
            // a new modifier press ends any earlier tap, so a second modifier makes it a chord
            PVI.cancelModifierTap();

            const [modifier, combination] = shortcut.key(e);
            if (combination !== modifier || e.metaKey) return;
            if (modifier === cfg.hz.actTrigger || !PVI.keymap?.entriesFor(modifier).length) return;

            PVI.tappedModifier = modifier;
            win.addEventListener("keyup", PVI.keyup_modifierTap, true);
            win.addEventListener("mousedown", PVI.cancelModifierTap, true);
            win.addEventListener("wheel", PVI.cancelModifierTap, { capture: true, passive: true });
        },
        cancelModifierTap: function () {
            if (!PVI.tappedModifier) return;
            PVI.tappedModifier = null;
            win.removeEventListener("keyup", PVI.keyup_modifierTap, true);
            win.removeEventListener("mousedown", PVI.cancelModifierTap, true);
            win.removeEventListener("wheel", PVI.cancelModifierTap, true);
        },
        keyup_modifierTap: function (e) {
            const chord = PVI.tappedModifier;
            if (!chord || shortcut.key(e)[0] !== chord) return;
            PVI.cancelModifierTap();
            if (PVI.iFrame) {
                chrome.runtime.sendMessage({ cmd: "from_frame", event: serializeEvent(e) });
                return;
            }
            const match = PVI.resolveShortcut(chord, e);
            if (match) shortcutActions[match.action.id](e);
        },
        keyup_freeze: function (e) {
            if (!e || shortcut.key(e)[0] === cfg.hz.actTrigger) {
                PVI.freeze = !isDisabled();
                PVI.keyup_freeze_on = false;
                win.removeEventListener("keyup", PVI.keyup_freeze, true);
            }
        },

        tbarClick: function (e) {
            const action = e.target.closest("[data-action]")?.dataset?.action;
            if (e.type === "mousedown") {
                if (e.button === 1 && action === "open") {
                    openTab(e);
                }
                return pdsp(e);
            }

            switch (action) {
                case "hide":
                    PVI.TBAR.style.display = "none";
                    break;
                case "gallery":
                    PVI.gallery();
                    break;
                case "download":
                    download();
                    break;
                case "goto":
                    PVI.runShortcutAction("album.jump");
                    break;
                case "preferences":
                    Port.send({ cmd: "options" });
                    break;
                case "rotate":
                    rotate(true);
                    break;
                case "fullscreen":
                    PVI.toggleFullscreen();
                    break;
                case "open":
                    openTab(e);
                    break;
                case "copy":
                    copyUrls(e);
                    break;
                case "copy_caption":
                    copyUrls(e, true);
                    break;
                case "copy_image":
                    copyImg();
                    break;
                default:
                    break;
            }
            pdsp(e);
        },

        keyup_pause: function (e) {
            if (!PVI.pauseIsDown) return;
            if (shortcut.key(e)[0] !== PVI.pauseKey) return;

            PVI.PLAYER.options({ inactivityTimeout: PVI.PLAYER._isAudio ? 0 : cfg.hz.hideControlsDelay });
            PVI.PLAYER.controls(cfg.hz.hideControlsDelay >= 0 || PVI.PLAYER._isAudio);
            PVI.PLAYER.userActive(PVI.PLAYER._isAudio || cfg.hz.hideControlsDelay === 0);
            if (PVI.pauseIsDown === 1) {
                PVI.playerIsPaused = !PVI.PLAYER.paused();
            } else if (PVI.pauseIsDown === 2) {
                PVI.PLAYER.playbackRate(1);
            }
            if (PVI.playerIsPaused) {
                PVI.PLAYER.pause();
            } else {
                PVI.PLAYER.play();
            }
            PVI.pauseIsDown = 0;
            win.removeEventListener("keyup", PVI.keyup_pause, true);
        },

        key_action: function (e) {
            if (!cfg) return;
            if (e?.type) PVI.lastEvent = e;

            if (PVI.iFrame) {
                if (PVI.state >= 0 && !e.defaultPrevented) {
                    chrome.runtime.sendMessage({
                        cmd: "from_frame",
                        action: "key_action",
                        event: serializeEvent(e),
                    });
                    // a release ends a tap in its own listener (keyup_modifierTap)
                    if (e.type !== "keyup") {
                        if (shortcut.isModifier(e)) PVI.trackModifierTap(e);
                        else PVI.cancelModifierTap();
                    }
                }
                return;
            }

            if (e.type === "keyup") {
                PVI.setCursorHint(e);
                return;
            }

            if (shortcut.isModifier(e)) {
                PVI.trackModifierTap(e);
                if (PVI.keyup_freeze_on || typeof PVI.freeze === "number") return;
                if (!e.repeat && PVI.fullZm && (e.shiftKey || e.altKey || e.ctrlKey)) PVI.m_move(e);
                if (e.repeat || shortcut.key(e)[0] !== cfg.hz.actTrigger) return;
                if (PVI.fireHide && PVI.state < 3)
                    if (isDisabled()) PVI.m_over({ relatedTarget: PVI.TRG });
                    else PVI.load(PVI.SRC === null ? PVI.TRG.IMGS_c_resolved : PVI.SRC);
                enableUntilPageReload();
                PVI.keyup_freeze_on = true;
                win.addEventListener("keyup", PVI.keyup_freeze, true);
                return;
            }

            PVI.cancelModifierTap();

            if (!e.repeat) {
                if (PVI.keyup_freeze_on) PVI.keyup_freeze();
            } else if (PVI.freeze === false && !PVI.fullZm && PVI.lastScrollTRG) {
                PVI.mover({ target: PVI.lastScrollTRG });
            }

            const chord = shortcut.chord(e);
            if (!chord || !PVI.keymap) return;
            const match = PVI.resolveShortcut(chord, e);
            if (!match) return;
            if (shortcutActions[match.action.id](e) !== false) pdsp(e);
        },

        gallery: function (state) {
            let album = PVI.stack[PVI.TRG?.IMGS_album] || [];
            if (album.length < 2) return;

            PVI.galleryState = state ?? (PVI.galleryState === 2 ? 1 : 2);

            PVI.GLR.style.display = PVI.galleryState === 2 ? "" : "none";

            if (PVI.galleryState === 0) {
                PVI.GLR.scrollTop = 0;
                PVI.GLR.textContent = "";

            } else if (PVI.galleryState === 1) {
                if (state === undefined) {
                    PVI.album(0);
                }

            } else {
                PVI.fzEnable();
                PVI.PLAYER?.pause();
                PVI.resetNode(PVI.TRG, true);

                if (!PVI.GLR.childElementCount) {
                    let nodes = [];
                    for (let i = 0; i < album.length; i++) {
                        if (!album[i][0]) continue;
                        let src = album[i][0];
                        let preview = album[i][2];
                        if (Array.isArray(src)) src = src[0];
                        if (!src) continue;
                        if (src[0] === "#") src = PVI.httpPrepend(src.slice(1));
                        let video = isVideoUrl(src) || album[i][1]?.includes(` type="videojs"`);

                        nodes.push({
                            tag: "div",
                            attrs: { class: video ? 'vid' : '' },
                            nodes: [{
                                tag: video && !preview ? "video" : "img",
                                attrs: {
                                    loading: "lazy",
                                    preload: "metadata",
                                    "data-idx": i,
                                    src: preview || src
                                }
                            }]
                        });
                    }
                    buildNodes(PVI.GLR, nodes);
                    setTimeout(() => PVI.GLR.scrollTop = 0, 100);

                } else if (state === undefined) {
                    setTimeout(() => PVI.GLR.querySelector(`[data-idx="${album[0]}"]`)?.scrollIntoView({ block: "center" }), 100);
                }

                // calculate gallery dimensions
                const GRID_SIZE = cfg.hz.galleryGridSize + 8;
                const ratio = window.innerWidth / window.innerHeight;
                const w = Math.floor(Math.ceil(Math.sqrt(album.length)) * Math.sqrt(ratio));
                const h = Math.max(2, Math.ceil(album.length / w));
                PVI.DIV.style.setProperty('--gallery-grid-size', `${cfg.hz.galleryGridSize}px`);
                PVI.GLR._height = Math.floor(Math.min(h * GRID_SIZE, window.innerHeight / 1.2)) + 16;
                PVI.GLR._width  = Math.floor(Math.min(w * GRID_SIZE, window.innerWidth  / 1.2)) + 16;
                // PVI.GLR._width = Math.floor(PVI.GLR._width / GRID_SIZE) * GRID_SIZE + 30;
                PVI.set(`data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="${PVI.GLR._width}" height="${PVI.GLR._height}"></svg>`);
            }
        },

        galleryClick: function (ev) {
            ev.preventDefault();
            if (ev.target.localName !== "img" && ev.target.localName !== "video") {
                // PVI.reset();
                return;
            }
            let idx = ev.target.dataset.idx;
            PVI.album("" + idx);
        },

        hiResToggle: function(e) {
            if (PVI.TRG.IMGS_HD_stack) {
                if (PVI.CAP) PVI.CAP.style.display = "none";
                PVI.TRG.IMGS_HD = !PVI.TRG.IMGS_HD;
                const stack = PVI.TRG.IMGS_c || PVI.TRG.IMGS_c_resolved;
                delete PVI.TRG.IMGS_c;
                PVI.set(PVI.TRG.IMGS_HD_stack);
                PVI.TRG.IMGS_HD_stack = stack;
            }
            if (e?.shiftKey) {
                cfg.hz.hiRes = !cfg.hz.hiRes;
            }
        },

        switchToHiResInFZ: function () {
            if (!PVI.fullZm || !PVI.TRG || cfg.hz.hiResOnFZ < 1) return false;
            if (PVI.TRG.IMGS_HD !== false) return false;
            if (PVI.IMG.naturalWidth < 800 && PVI.IMG.naturalHeight < 800) return false;
            var ratio = PVI.IMG.naturalWidth / PVI.IMG.naturalHeight;
            if ((ratio < 1 ? 1 / ratio : ratio) < cfg.hz.hiResOnFZ) return false;
            PVI.show("load");
            PVI.hiResToggle();
            return true;
        },

        toggleFullscreen: function () {
            if (doc.fullscreenElement) {
                doc.exitFullscreen();
            } else {
                PVI.fzEnable(null, null, true);
                PVI.ROOT.requestFullscreen({ navigationUI: "hide" });
            }
        },

        fzEnable: function (e, mode, noAnimation) {
            if (!e && PVI.fullZm) return;
            doc.removeEventListener("wheel", PVI.onPageScroll, true);
            // entering full-zoom animates, except when "Always view in full-zoom" does it automatically
            if (!PVI.fullZm && (!cfg.hz.fzDefault || PVI.fzDefaultSuspended) && (e || !PVI.galleryState) && !noAnimation) transitionOnce();
            PVI.fullZm = PVI.fullZm || cfg.hz.fzMode;
            if (e?.shiftKey) PVI.fullZm = PVI.fullZm === 1 ? 2 : 1;
            if (PVI.iFrame) return;
            PVI.switchToHiResInFZ();
            PVI.DIV.style.transition = "";
            PVI.DIV.style.animation = "";
            if (PVI.anim.maxDelay) {
                setTimeout(function () {
                    if (!PVI.fullZm) return;
                    PVI.DIV.style.transition = "all 0s";
                    PVI.DIV.style.animation = "none";
                }, PVI.anim.maxDelay * 2);
            }
            if (PVI.state > 2) {
                if (!mode && cfg.hz.resizeModeType === "memory") {
                    mode = cfg.hz.resizeMode;
                }
                PVI.resizeMode = mode || cfg.hz.resizeModeType || RESIZE_MODE.ORIG;
                if (PVI.state === 3) {
                    PVI.m_move();
                } else if (PVI.fullZm !== 2) {
                    PVI.resize(PVI.resizeMode || false);
                } else {
                    PVI.resize(PVI.resizeMode || false, [0, 0]);
                }
            }
            if (!PVI.iFrame) win.addEventListener("mousemove", PVI.m_move, true);
            win.addEventListener("click", PVI.fzClickAct, true);
            PVI.DIV.classList.remove(`fz${PVI.fullZm === 1 ? 2 : 1}`);
            PVI.DIV.classList.add("fz", `fz${PVI.fullZm}`);
            doc.documentElement.classList.add("imagus-fz");
            PVI.setCursorHint();
            if (!PVI.iFrame) {
                chrome.runtime.sendMessage({ cmd: "to_frame", fullZm: PVI.fullZm });
            }
        },

        // Leaves full-zoom, returning to the pop-up beside the pointer.
        fzDisable: function () {
            if (!PVI.fullZm) return;
            PVI.fullZm = false;
            // "Always view in full-zoom" stays off until the pop-up closes, even when the page
            // replaces the element under the pointer and the pop-up reloads for the new one
            PVI.fzDefaultSuspended = true;
            doc.addEventListener("wheel", PVI.onPageScroll, { capture: true, passive: true });
            if (PVI.iFrame) return;
            if (doc.fullscreenElement === PVI.ROOT) doc.exitFullscreen();
            win.removeEventListener("click", PVI.fzClickAct, true);
            win.removeEventListener("mouseup", PVI.fzDragEnd, true);
            PVI.DIV.classList.remove("fz", "fz1", "fz2", "dragging");
            doc.documentElement.classList.remove("imagus-fz");
            PVI.DIV.style.transition = "";
            PVI.DIV.style.animation = "";
            transitionOnce();
            PVI.setCursor();
            PVI.show();
            chrome.runtime.sendMessage({ cmd: "to_frame", fullZm: false });
        },

        fzDragEnd: function () {
            PVI.fullZm = PVI.fullZm > 1 ? 2 : 1;
            win.removeEventListener("mouseup", PVI.fzDragEnd, true);
            PVI.setCursor();
            PVI.DIV.classList.remove("dragging");
            PVI.setCursorHint();
        },

        fzClickAct: function (e) {
            if (e.button !== 0) return;
            if (e?.type) PVI.lastEvent = e;

            // get the real target element if clicked inside shadow DOM
            const target = e.composedPath()[0];

            if (mdownstart === false) {
                mdownstart = null;
                pdsp(e);
                return;
            }

            if (PVI.GLR.contains(target) || PVI.TBAR?.contains(target)) {
                // clicking inside the gallery or toolbar - ignore
                return;
            }

            if (PVI.isVideo() && target?.closest?.(".vjs-control-bar")) {
                // leave Video.js controls to their own click handlers
                return;
            }

            if (PVI.VIDEOJS?.contains(target)) {
                if (target.matches("video, .vjs-poster, .vjs-poster *") && target instanceof Element) {
                    const rect = target.getBoundingClientRect();
                    const y = e.clientY - rect.top - target.clientTop;
                    if (y < Math.min(PVI.CNT.clientHeight - 40, (2 * PVI.CNT.clientHeight) / 3)) {
                        PVI.DIV.click();

                    } else if (
                        y < PVI.CNT.clientHeight - 40 &&
                        y > (2 * PVI.CNT.clientHeight) / 3
                    ) {
                        if (PVI.PLAYER.paused()) {
                            PVI.PLAYER.play();
                        } else {
                            PVI.PLAYER.pause();
                        }
                    }
                    pdsp(e);
                }

            } else if (PVI.DIV.contains(target) && PVI.GLR.childElementCount > 0) {
                PVI.gallery();

            } else {
                PVI.reset(true);
            }

            if (target.IMGS_ || PVI.ROOT.shadowRoot.contains(target) || PVI.ROOT === target) pdsp(e);
        },

        onPageScroll: function (e) {
            if (e) {
                if (PVI.fullZm) return;
                if (!e.target.IMGS_ && e.target !== PVI.ROOT) {
                    if (PVI.lastScrollTRG && PVI.lastScrollTRG !== e.target) {
                        PVI.lastScrollTRG = false;
                    } else if (PVI.lastScrollTRG !== false) {
                        PVI.lastScrollTRG = e.target;
                    }
                }
            }
            if (PVI.freeze || PVI.keyup_freeze_on) return;
            if (e) {
                if (PVI.fireHide) PVI.m_over({ relatedTarget: PVI.TRG });
                savePointerPos(e);
            }
            PVI.freeze = true;
            win.addEventListener("mousemove", PVI.mover, true);
        },

        mover: function (e) {
            if (PVI.x === e.clientX && PVI.y === e.clientY) return;
            win.removeEventListener("mousemove", PVI.mover, true);
            if (PVI.keyup_freeze_on) {
                PVI.lastScrollTRG = null;
                return;
            }
            if (PVI.freeze === true) PVI.freeze = !isDisabled();
            if (PVI.lastScrollTRG !== e.target) {
                PVI.hideTime -= 1e3;
                PVI.m_over(e);
            }
            PVI.lastScrollTRG = null;
        },

        /**
         * returns:
         *   0 - should not scroll
         *   1 - should scroll album
         *   2 - should scroll video
         */
        shouldScroll: function (e, target) {
            const gap = 100;
            let x = e?.clientX ?? PVI.x;
            let y = e?.clientY ?? PVI.y;
            target ||= e?.target;
            const isScroll =
                PVI.TRG &&
                cfg.hz.pileWheel &&
                !e?.altKey &&
                (
                    !PVI.fullZm ||
                    e?.shiftKey ||
                    x < gap ||
                    y < gap ||
                    win.innerWidth - x < gap ||
                    win.innerHeight - y < gap ||
                    target && !PVI.DIV.contains(target)
                );
            if (PVI.isVideo() && (
                e?.ctrlKey ||
                !PVI.TRG?.IMGS_album && !cfg.hz.scrollVideoWithCtrl && isScroll ||
                target?.closest?.(".vjs-progress-control, .vjs-volume-panel") && !e?.shiftKey && !e?.altKey
            )) {
                return 2;
            }

            if (PVI.TRG?.IMGS_album && isScroll) return 1;

            return 0;
        },

        isVideo: function() {
            return PVI.CNT === PVI.VID || PVI.CNT === PVI.VIDEOJS;
        },

        isFullscreenVideo: function () {
            return PVI.isVideo() && !!(win.fullScreen || doc.fullscreenElement || (topWinW === win.screen.width && topWinH === win.screen.height));
        },

        // The flags that `when` expressions in common/keybindings.js test.
        shortcutContext: function () {
            return {
                pending: PVI.state < 3 && !!PVI.fireHide,
                popup: PVI.state > 2 || !!PVI.LDR_msg,
                visible: PVI.state === 4,
                fullZm: !!PVI.fullZm,
                album: !!PVI.TRG?.IMGS_album,
                video: PVI.isVideo(),
                image: PVI.CNT === PVI.IMG,
                singleArrowSeek: !!cfg.hz.singleArrowTimeJumpInAlbum,
            };
        },

        // Finds the binding a chord runs right now, if any, for the key event `e`.
        resolveShortcut: function (chord, e) {
            const inTextInput = !!cfg.hz.scOffInInput && isTextInput(e.target);
            return PVI.keymap.resolve(chord, PVI.shortcutContext(), { inTextInput });
        },

        // Runs an action directly, for the toolbar, the mouse wheel, and right-click full-zoom,
        // so they keep working however the action's keys are bound.  Like a key press, it's
        // forwarded from an iframe to the top frame, and it does nothing outside the action's
        // context.
        runShortcutAction: function (actionId, e = {}) {
            if (PVI.iFrame) {
                chrome.runtime.sendMessage({ cmd: "from_frame", shortcutAction: actionId, event: serializeEvent(e) });
                return;
            }
            if (!e.repeat && PVI.keyup_freeze_on) PVI.keyup_freeze();
            const isActive = Keybindings.compileWhen(Keybindings.getAction(actionId).when);
            if (!isActive(PVI.shortcutContext())) return;
            return shortcutActions[actionId](e);
        },

        loadKeymap: function () {
            PVI.keymap = Keybindings.createKeymap(cfg.keybindings);
            // LEGACY-KEYS: sieve rules may read the old single-key settings
            cfg.keys = LegacyKeys.view(PVI.keymap);
        },

        // for backward compatibility with Extension rule
        wheeler: function () {},

        onWheel: function (e) {
            PVI.lastEvent = e;
            if (e.clientX >= winW || e.clientY >= winH || PVI.state < 0) return;
            const target =
                PVI.ROOT.shadowRoot.elementsFromPoint?.(e.clientX, e.clientY)?.[0] ||
                doc.elementsFromPoint(e.clientX, e.clientY)?.[0];
            // const target = getElementsFromPoint(e.clientX, e.clientY)?.[0];
            if (!target) return;

            if (PVI.DIV.contains(target) &&
                target.closest(".imagus-sidebar, .vjs-control-bar") &&
                !target.closest(".vjs-progress-control, .vjs-volume-panel")
            ) {
                return;
            }

            var d = cfg.hz.scrollDelay;
            if (PVI.state > 2 && d >= 20)
                if (e.timeStamp - (PVI.lastScrollTime || 0) < d) d = null;
                else PVI.lastScrollTime = e.timeStamp;

            const scroll = PVI.shouldScroll(e, target);
            if (scroll === 2) {
                pdsp(e);
                if (e.timeStamp - lastZoomScrollTime < 500) {
                    return;
                }
                let wheelDown = cfg.hz.invertWheel ? e.deltaY < 0 : e.deltaY > 0;
                if (target.closest(".vjs-volume-panel")) {
                    if (cfg.hz.mediaVolOrient === "vertical" && !cfg.hz.invertWheel) wheelDown = !wheelDown;
                    PVI.runShortcutAction(wheelDown ? "media.volumeUp" : "media.volumeDown");
                } else if (PVI.state === 4) {
                    PVI.runShortcutAction(wheelDown ? "media.forward" : "media.back");
                }
                return;

            } else if (PVI.galleryState === 2 && PVI.GLR.contains(target) && e.ctrlKey) {
                pdsp(e);
                cfg.hz.galleryGridSize = Math.round(cfg.hz.galleryGridSize * (e.deltaY < 0 ? 1.25 : (1 / 1.25)));
                Port.send({ cmd: "savePrefs", prefs: { hz: { galleryGridSize: cfg.hz.galleryGridSize } } });
                PVI.gallery(2);
                return;

            } else if (PVI.galleryState === 2 && PVI.GLR.contains(target) && !e.altKey) {
                // scroll over gallery
                return;

            } else if (scroll === 1) {
                if (d !== null) {
                    if (e.timeStamp - lastZoomScrollTime < 500) {
                        pdsp(e);
                        return;
                    }
                    if (cfg.hz.smoothScroll) {
                        let rawDelta;
                        if (cfg.hz.pileWheel === 2) {
                            if (!e.deltaX && !e.wheelDeltaX) return;
                            rawDelta = e.deltaX || -e.wheelDeltaX || 0;
                        } else {
                            rawDelta = e.deltaY || -e.wheelDelta || 0;
                        }
                        albumDeltaAccum += rawDelta;
                        clearTimeout(albumDeltaTimer);
                        albumDeltaTimer = setTimeout(() => albumDeltaAccum = 0, 200);
                        if (Math.abs(albumDeltaAccum) >= 80) {
                            PVI.album(albumDeltaAccum > 0 ? 1 : -1, true);
                            albumDeltaAccum = 0;
                        }
                    } else {
                        if (cfg.hz.pileWheel === 2) {
                            if (!e.deltaX && !e.wheelDeltaX) return;
                            d = (e.deltaX || -e.wheelDeltaX) > 0;
                        } else d = (e.deltaY || -e.wheelDelta) > 0;
                        PVI.album(d ? 1 : -1, true);
                    }
                }
                pdsp(e);
                return;

            } else if (PVI.fullZm) {
                if (d !== null) {
                    lastZoomScrollTime = e.timeStamp;
                    const xy_img = PVI.DIV.contains(target) ? [e.clientX, e.clientY] : [];
                    wheelLastXY = PVI.fullZm > 1 ? xy_img : null;

                    if (cfg.hz.smoothScroll) {
                        wheelDeltaAccum += (e.deltaY || -e.wheelDelta || 0);
                        if (!wheelRAF) {
                            wheelRAF = requestAnimationFrame(applyAccumulatedZoom);
                        }
                    } else {
                        PVI.resize((e.deltaY || -e.wheelDelta) > 0 ? "-" : "+", xy_img);
                    }
                }
                pdsp(e);
                return;
            }
            PVI.lastScrollTRG = PVI.TRG;
            PVI.reset();
        },

        setCursor: function (cursor) {
            doc.documentElement.style.setProperty("cursor", cursor || "", "important");
            PVI.DIV.style.setProperty("cursor", cursor || "");
        },

        setCursorHint: function (e, target, state) {
            const cursorHintsEnabled = cfg?.hz?.cursorHintsOnHovered || cfg?.hz?.cursorHints;
            if (!cursorHintsEnabled || e === false || target?.nodeName === 'IFRAME') {
                PVI.CUR?.classList.remove("show");
                return;
            }
            PVI.create();
            if (!PVI.CUR) return;

            const x = e?.clientX !== undefined ? e.clientX : PVI.x;
            const y = e?.clientY !== undefined ? e.clientY : PVI.y;
            if (x === undefined || y === undefined || x < 0 || x >= winW || y < 0 || y >= winH) {
                PVI.CUR.classList.remove("show");
                return;
            }

            e = e?.type ? e : PVI.lastEvent;
            target ||= getElementFromPoint(x, y) || e?.target;
            const isTrgHover = state === "hover" || (!PVI.fullZm && PVI.lastTRGStyle.cursor !== null);
            if (!isTrgHover && PVI.state < 4 || target && win.getComputedStyle(target)?.cursor === "none") {
                PVI.CUR.classList.remove("show");
                return;
            }

            if (isTrgHover && PVI.state < 4) {
                if (!cfg?.hz?.cursorHintsOnHovered) return;
                PVI.CUR.classList.remove("show", "scroll", "scroll-h", "zoom", "hover", "key", "mouse");
                if (cfg.hz.actTrigger === "m2" && !isDisabled()) {
                    PVI.CUR.classList.add("mouse", "show");
                } else if (["shift", "ctrl", "alt"].includes(cfg.hz.actTrigger) && !isDisabled()) {
                    PVI.CUR.dataset.content = cfg.hz.actTrigger;
                    PVI.CUR.classList.add("key", "show");
                } else if (!PVI.CUR.classList.contains("hover") && cfg.hz.delay >= 300) {
                    PVI.CUR.classList.add("hover", "show");
                } else {
                    PVI.CUR.classList.remove("show");
                    return;
                }
            } else {
                if (!cfg?.hz?.cursorHints) return;
                const scroll = PVI.shouldScroll(e, target);
                if (scroll === 0 && !PVI.fullZm) return;
                const isControlBar = target?.closest?.(".imagus-sidebar, .vjs-control-bar") && !target?.closest?.(".vjs-progress-control, .vjs-volume-panel");
                const isGallery = PVI.galleryState === 2 && PVI.GLR.contains(target) && !e.altKey;
                const isDragging = PVI.DIV.classList.contains("dragging");

                if (!isGallery && !isDragging && !isControlBar) {
                    PVI.CUR.classList.remove("hover", "mouse", "key");
                    PVI.CUR.classList.toggle("scroll", scroll === 1);
                    PVI.CUR.classList.toggle("scroll-h", scroll === 2);
                    PVI.CUR.classList.toggle("zoom", scroll === 0 && !!PVI.fullZm);
                    PVI.CUR.classList.toggle("show", scroll > 0 || !!PVI.fullZm);
                } else {
                    PVI.CUR.classList.remove("show");
                    return;
                }
            }

            const hoverHint = PVI.CUR.classList.contains("mouse") || PVI.CUR.classList.contains("hover") || PVI.CUR.classList.contains("key");
            const rSide = winW - x;
            const bSide = winH - y;
            if (hoverHint) {
                // we to align centers of the hint and the loader
                let left, top;
                if (cfg.hz.placement === 1) {
                    left = cfg.hz.minPopupDistance;
                    top = PVI.wh.ldrH / 2;
                } else {
                    left = 13;
                    top = y < bSide ? -13 : PVI.wh.ldrH + 13;
                }
                left = x - (x < rSide ? -left : PVI.wh.ldrW + left);
                top = y - top;
                PVI.CUR.style.left = left + (PVI.wh.ldrW - PVI.wh.curW) / 2 + "px";
                PVI.CUR.style.top = top + (PVI.wh.ldrH - PVI.wh.curH) / 2 + "px";
            } else {
                PVI.CUR.style.left = (x + PVI.wh.curW + 10 <= winW ? x + 10 : x - PVI.wh.curW - 0) + "px";
                PVI.CUR.style.top = Math.max(0, Math.min(y, winH - PVI.wh.curH)) + "px";
            }
        },

        resize: function (x, xy_img) {
            if (PVI.state !== 4 || !PVI.fullZm) return;
            var s = PVI.TRG?.IMGS_SVG ? PVI.stack[PVI.IMG.src].slice() : [PVI.CNT.naturalWidth, PVI.CNT.naturalHeight];
            var rot = PVI.popupRotation() % 180;
            viewportDimensions();
            if (rot) s.reverse();
            let winWI = winW - PVI.DBOX["wpb"] - PVI.DBOX["wm"];
            let winHI = winH - PVI.DBOX["hpb"] - PVI.DBOX["hm"] - PVI.getCapHeight();
            if (x === RESIZE_MODE.ZOOMLOCK) {
                s[0] *= cfg.hz.lockedZoom || 1;
                s[1] *= cfg.hz.lockedZoom || 1;
            } else if (x === RESIZE_MODE.FIT || x === false) {
                if (winWI / winHI < s[0] / s[1]) {
                    x = winWI > s[0] ? false : RESIZE_MODE.FITW;
                } else {
                    x = winHI > s[1] ? false : RESIZE_MODE.FITH;
                }
            } else if (x === RESIZE_MODE.FITBOTH) {
                if (winWI / winHI < s[0] / s[1]) {
                    x = RESIZE_MODE.FITW;
                } else {
                    x = RESIZE_MODE.FITH;
                }
            }
            let incrementalZoom;
            switch (typeof x === "number" ? "num" : x) {
                case RESIZE_MODE.FITW:
                    s[1] *= winWI / s[0];
                    s[0] = winWI;
                    break;
                case RESIZE_MODE.FITH:
                    s[0] *= winHI / s[1];
                    s[1] = winHI;
                    break;
                case "+":
                case "-":
                case "num": {
                    incrementalZoom = true;
                    let k = [parseInt(PVI.DIV.style.width, 10), 0];
                    k[1] = (k[0] * s[rot ? 0 : 1]) / s[rot ? 1 : 0];
                    if (xy_img) {
                        if (PVI.fullZm > 1 && xy_img.length) {
                            xy_img[0] -= parseFloat(PVI.BOX.style.left) || 0;
                            xy_img[1] -= parseFloat(PVI.BOX.style.top) || 0;
                        }
                        if (xy_img[1] === undefined) {
                            xy_img[0] = k[0] / 2;
                            xy_img[1] = k[1] / 2;
                        }
                        xy_img[0] /= k[rot ? 1 : 0];
                        xy_img[1] /= k[rot ? 0 : 1];
                    }
                    x = typeof x === "number" ?
                        Math.max(0.25, Math.min(4, Math.exp(-x * 0.002877))) :
                        x === "+" ? 1.25 : 1/1.25;
                    s[0] = x * Math.max(16, k[rot ? 1 : 0]);
                    s[1] = x * Math.max(16, k[rot ? 0 : 1]);
                    if (xy_img) {
                        xy_img[0] *= k[rot ? 1 : 0] - s[0];
                        xy_img[1] *= k[rot ? 0 : 1] - s[1];
                    }
                    transitionOnce();
                    break;
                }
            }

            if (PVI.resizeMode === RESIZE_MODE.ZOOMLOCK) {
                const natW = PVI.TRG.IMGS_SVG ? PVI.stack[PVI.IMG.src][0] : PVI.CNT.naturalWidth;
                const zoom = natW > 0 ? s[rot ? 1 : 0] / natW : 1;
                if (zoom !== cfg.hz.lockedZoom) {
                    cfg.hz.lockedZoom = zoom;
                    Port.send({ cmd: "savePrefs", prefs: { hz: { lockedZoom: cfg.hz.lockedZoom } } });
                }
            }
            if (!xy_img) xy_img = [true, null];
            xy_img.push(Math.floor(s[rot ? 1 : 0]), Math.ceil(s[rot ? 0 : 1]));
            PVI.m_move(xy_img, incrementalZoom);
        },

        m_leave: function (e) {
            PVI.setCursorHint(false);
            if (PVI.fullZm || !PVI.fireHide || e?.relatedTarget || PVI.iFrame) return;
            if (PVI.x === e.clientX && PVI.y === e.clientY) return;
            PVI.m_over({ relatedTarget: PVI.TRG, clientX: e.clientX, clientY: e.clientY });
        },

        m_over: function (e) {
            if (isDisabled() && (PVI.freeze || e[cfg._freezeTriggerEventKey]) || PVI.state < 0 ||
                PVI.fullZm || doc.fullscreenElement && doc.fullscreenElement !== PVI.ROOT
            ) {
                return;
            }

            var src, trg, cache;
            var isFrozen = PVI.freeze && !isDisabled() && !e[cfg._freezeTriggerEventKey];

            if (e.target === PVI.ROOT) return;

            if (PVI.fireHide) {
                // Coming off the pop-up back onto its element changes nothing, but coming off it onto
                // another element is a move like any other.
                const isFromPopup = e.relatedTarget === PVI.ROOT || (e.relatedTarget || e).IMGS_;
                if (e.target && (e.target.IMGS_ || (isFromPopup && e.target === PVI.TRG))) return;
                // A change under a still pointer (the page replacing the element there or sliding another one
                // under it, or the pop-up resizing off it) leaves a pop-up alone, so it stays on what the user
                // pointed at until the pointer moves.  Without a pop-up, the same change (e.g., the page
                // scrolling) moves the hover mark to the element now under the pointer.
                if (PVI.state > 2 && e.type === "mouseover" && e.clientX === PVI.x && e.clientY === PVI.y) return;
                if (PVI.CAP) {
                    PVI.CAP.style.display = "none";
                    PVI.CAP.children[0].style.display = "none";
                    PVI.CAP_TIME.style.display = "none";
                }
                clearTimeout(PVI.timers.preview);
                clearInterval(PVI.timers.onReady);
                if (PVI.timers.resolver) {
                    clearTimeout(PVI.timers.resolver);
                    PVI.timers.resolver = null;
                }
                if (e.relatedTarget) {
                    PVI.showHVR(false, e.relatedTarget);
                    PVI.setCursorHint(false);
                    // the hover marks are on the pop-up's element, which the pointer may have left by
                    // way of the pop-up
                    const markedElement = PVI.TRG ?? e.relatedTarget;
                    const ls = PVI.lastTRGStyle;
                    if (ls.outline !== null) {
                        markedElement.style.outline = ls.outline;
                        ls.outline = null;
                    }
                    if (ls.cursor !== null) {
                        markedElement.style.cursor = ls.cursor;
                        ls.cursor = null;
                    }
                }
                if (PVI.nodeToReset) {
                    PVI.resetNode(PVI.nodeToReset);
                    PVI.nodeToReset = null;
                }
                if (PVI.TRG) {
                    if (PVI.DIV)
                        if (PVI.timers.no_anim_in_album) {
                            PVI.timers.no_anim_in_album = null;
                            PVI.DIV.style.transition = PVI.anim.css;
                        }
                    if (PVI.TRG?.IMGS_title) {
                        PVI.TRG.title = PVI.TRG.IMGS_title;
                        PVI.TRG.IMGS_title = null;
                    }
                    PVI.TRG = null;
                }
                if (PVI.hideTime === 0 && PVI.state < 3) PVI.hideTime = Date.now();
                if (!e.target) {
                    PVI.hide(e);
                    return;
                }
            }

            trg = e.target;
            if (trg.IMGS_c === true || trg.IMGS_m_over) {
                if (PVI.fireHide) PVI.hide(e);
                PVI.showHVR(false);
                return;
            }

            if (e.target?.clientWidth > topWinW * 0.8 && e.target?.clientHeight > topWinH * 0.8 && !e.target.shadowRoot) return;
            if (trg.IMGS_c && trg.IMGS_c !== true) {
                cache = trg.IMGS_c;
            }
            if (!cache)
                if (trg.IMGS_c_resolved) src = trg.IMGS_c_resolved;
                else PVI.TRG = trg;
            if (cache || src || (src = PVI.find(trg, e.clientX, e.clientY)) || src === null) {
                if (src === 1) src = false;
                clearTimeout(PVI.timers.preview);
                if (!cfg.hz.waitHide) clearTimeout(PVI.timers.anim_end);
                if (!PVI.iFrame) win.addEventListener("mousemove", PVI.m_move, true);
                if (!cache && src && !trg.IMGS_c_resolved) {
                    if (cfg.hz.preload === 2 && !PVI.stack[src]) PVI._preload(src);
                    trg.IMGS_c_resolved = src;
                }
                PVI.TRG = trg;
                PVI.SRC = cache || src;
                savePointerPos(e);

                if (cfg.hz.debugRules && src?.params?.rule) {
                    console.log(`Imagus FOUND: Rule ${src.params.rule.id}/${cfg.sieve[src.params.rule.id]?.name}:`, { src, trg });
                }

                if (
                    !isFrozen &&
                    (!cfg.hz.waitHide || cfg.hz.delay < 15) &&
                    ((PVI.fireHide && PVI.state > 2) || PVI.state === 2 || (PVI.hideTime && Date.now() - PVI.hideTime < 200))
                ) {
                    if (PVI.hideTime) PVI.hideTime = 0;
                    PVI.fireHide = 1;
                    PVI.load(PVI.SRC);
                    return;
                }
                if (PVI.fireHide && PVI.state > 2 && (cfg.hz.waitHide || !isDisabled())) {
                    PVI.hide(e);
                    if (!PVI.anim.maxDelay && !PVI.iFrame) win.addEventListener("mousemove", PVI.m_move, true);
                    if (PVI.hideTime) PVI.hideTime = 0;
                }
                PVI.fireHide = true;
                if (cfg.hz.markOnHovered && (isFrozen || cfg.hz.delay >= 25))
                    if (cfg.hz.markOnHovered === "cr" || cfg.hz.markOnHovered === "both") {
                        PVI.lastTRGStyle.cursor = trg.style.cursor;
                        if (cfg.hz.cursorHintsOnHovered) {
                            PVI.setCursorHint(e, null, "hover");
                        } else {
                            trg.style.cursor = "zoom-in";
                        }
                    }
                    if (cfg.hz.markOnHovered === "styled" || cfg.hz.markOnHovered === "both") {
                        PVI.showHVR(true);
                    }
                if (isFrozen) {
                    clearTimeout(PVI.timers.resolver);
                    return;
                }
                enableUntilPageReload();
                var delay = (PVI.state === 2 || PVI.hideTime) && cfg.hz.waitHide ? Math.max(PVI.anim.maxDelay, cfg.hz.delay) : cfg.hz.delay;
                if (delay) PVI.timers.preview = setTimeout(PVI.load, delay);
                else PVI.load(PVI.SRC);

            } else if (trg.shadowRoot) {
                if (!trg.IMGS_m_over) {
                    trg.shadowRoot.addEventListener("mouseover", PVI.m_over, true);
                    trg.IMGS_m_over = true;
                }

            } else {
                trg.IMGS_c = true;
                PVI.TRG = null;
                if (PVI.fireHide) PVI.hide(e);
                PVI.showHVR(false);
            }
        },

        showHVR: function (visible = true, target) {
            PVI.create();
            if (!PVI.HVR) return;
            clearTimeout(PVI.timers.hvr_hide);
            if (!visible) {
                if (PVI.HVR?.style.opacity !== "0" && (!target || !PVI.TRG || target === PVI.TRG || PVI.ROOT.contains(target))) {
                    PVI.timers.hvr_hide = setTimeout(() => PVI.HVR.style.opacity = "0", 0);
                }
                return;
            }
            if (!PVI.TRG || !PVI.TRG.isConnected || cfg.hz.markOnHovered !== "styled" && cfg.hz.markOnHovered !== "both") return;
            PVI.HVR.TRG = PVI.TRG;
            PVI.placeHVR();
            const style = win.getComputedStyle(PVI.TRG);
            PVI.HVR.style.borderTopLeftRadius     = (parseInt(style.borderTopLeftRadius, 10) || 2) + "px";
            PVI.HVR.style.borderTopRightRadius    = (parseInt(style.borderTopRightRadius, 10) || 2) + "px";
            PVI.HVR.style.borderBottomLeftRadius  = (parseInt(style.borderBottomLeftRadius, 10) || 2) + "px";
            PVI.HVR.style.borderBottomRightRadius = (parseInt(style.borderBottomRightRadius, 10) || 2) + "px";
            PVI.HVR.style.display = "block";
            PVI.HVR.style.opacity = "1";
            // scroll events don't bubble, so capturing them catches scrolling containers, too
            win.addEventListener("scroll", PVI.followHVR, { capture: true, passive: true });
        },

        // Sizes and places the hover mark over its element, unless the page has removed it.
        placeHVR: function () {
            if (!PVI.HVR.TRG?.isConnected) return;
            const rect = PVI.HVR.TRG.getBoundingClientRect();
            PVI.HVR.style.width = rect.width + "px";
            PVI.HVR.style.height = rect.height + "px";
            PVI.HVR.style.left = rect.x + "px";
            PVI.HVR.style.top = rect.y + "px";
        },

        // Keeps the hover mark on its element while the page, or a container in it, scrolls.  Until
        // the pointer moves again, the mark jumps instead of gliding, so it neither trails its element
        // nor slides in from far away when the scroll brings another element under the pointer.
        followHVR: function () {
            // a hidden mark that has finished fading out has nothing left to follow
            if (!PVI.HVR || PVI.HVR.style.opacity === "0" && win.getComputedStyle(PVI.HVR).opacity === "0") {
                win.removeEventListener("scroll", PVI.followHVR, true);
                return;
            }
            if (!hoverMarkScrollPointer) {
                hoverMarkScrollPointer = { x: PVI.x, y: PVI.y };
                PVI.HVR.classList.add("scrolled");
                win.addEventListener("mousemove", PVI.releaseHVR, { capture: true, passive: true });
            }
            if (hoverMarkFrame) return;
            hoverMarkFrame = win.requestAnimationFrame(function () {
                hoverMarkFrame = null;
                PVI.placeHVR();
            });
        },

        // Lets the hover mark glide between elements again once the pointer moves.
        releaseHVR: function (e) {
            if (e.clientX === hoverMarkScrollPointer.x && e.clientY === hoverMarkScrollPointer.y) return;
            hoverMarkScrollPointer = null;
            PVI.HVR?.classList.remove("scrolled");
            win.removeEventListener("mousemove", PVI.releaseHVR, true);
        },

        load: function (src) {
            if ((cfg.hz.waitHide || !isDisabled()) && PVI.anim.maxDelay && !PVI.iFrame) win.addEventListener("mousemove", PVI.m_move, true);
            if (!PVI.TRG) return;
            if (src === undefined) src = (cfg.hz.delayOnIdle && PVI.TRG.IMGS_c_resolved) || PVI.SRC;
            if (PVI.SRC !== undefined) PVI.SRC = undefined;
            PVI.TBOX = (PVI.TRG.IMGS_overflowParent || PVI.TRG).getBoundingClientRect();
            PVI.TBOX.Left = PVI.TBOX.left + win.pageXOffset;
            PVI.TBOX.Right = PVI.TBOX.Left + PVI.TBOX.width;
            PVI.TBOX.Top = PVI.TBOX.top + win.pageYOffset;
            PVI.TBOX.Bottom = PVI.TBOX.Top + PVI.TBOX.height;

            if ((cfg.hz.markOnHovered === "cr" || cfg.hz.markOnHovered === "both") && PVI.lastTRGStyle.cursor !== null) {
                if (PVI.DIV) PVI.DIV.style.cursor = "";
                PVI.TRG.style.cursor = PVI.lastTRGStyle.cursor;
                PVI.lastTRGStyle.cursor = null;
                PVI.setCursorHint();
            }
            if (src === null || (src && src.params) || src === false) {
                if (src === false || (src && (src = PVI.resolve(src.URL, src.params, PVI.TRG)) === 1)) {
                    PVI.create();
                    PVI.show("R_js");
                    return;
                }
                if (src === false) {
                    PVI.reset();
                    return;
                }
                if (src === null) {
                    if (PVI.state < 4 || !PVI.TRG.IMGS_c) {
                        if (PVI.state > 3) PVI.IMG.removeAttribute("src");
                        PVI.create();
                        PVI.show("res");
                    }
                    return;
                }
            }
            if (PVI.TRG.IMGS_album) {
                const idx = PVI.TRG.IMGS_album_idx ?? PVI.stack[PVI.TRG.IMGS_album][0];
                PVI.album(String(idx));
                return;
            }
            PVI.set(src);
        },

        m_move: function (e, incrementalZoom) {
            if (e && PVI.x === e.clientX && PVI.y === e.clientY || PVI.state < 0 ||
                doc.fullscreenElement && doc.fullscreenElement !== PVI.ROOT
            ) {
                return;
            }
            if (e?.type) PVI.lastEvent = e;
            rotate(0);
            let trg = e?.target;
            while (trg?.shadowRoot && trg !== PVI.TRG && e.clientX && e.clientY) {
                const newTrg = trg.shadowRoot.elementsFromPoint(e.clientX, e.clientY)?.[0];
                if (!newTrg || newTrg === trg) break;
                trg = newTrg;
            }

            if (PVI.fullZm) {
                const target = PVI.ROOT.shadowRoot.elementsFromPoint(e?.clientX ?? PVI.x, e?.clientY ?? PVI.y)?.[0] || trg;
                if (cfg.hz.cursorHints) {
                    PVI.setCursorHint(e, target);
                } else {
                    if (PVI.shouldScroll(e, target)) {
                        PVI.setCursor();
                    } else if (trg) {
                        if (PVI.fullZm !== 3) {
                            PVI.setCursor("zoom-in");
                        }
                    }
                }
                // that's keydown event
                if (trg && !e.clientX) {
                    e.preventDefault();
                    return;
                }

                var x = PVI.x,
                    y = PVI.y,
                    w,
                    h;
                if (!e) e = {};
                const rot = PVI.state === 4 && PVI.popupRotation() % 180;
                if (mdownstart === true) mdownstart = false;
                if (trg) {
                    savePointerPos(e);
                }
                if (PVI.fullZm > 1 && e[0] !== true) {
                    w = PVI.BOX.style;
                    if (PVI.fullZm === 3 && trg) {
                        x = parseFloat(w.left) - x + e.clientX;
                        y = parseFloat(w.top) - y + e.clientY;
                    } else if (e[1] !== undefined) {
                        x = parseFloat(w.left) + e[0];
                        y = parseFloat(w.top) + e[1];
                    } else x = null;
                } else {
                    if (PVI.BOX === PVI.DIV) {
                        if (PVI.TRG.IMGS_SVG) {
                            h = PVI.stack[PVI.IMG.src];
                            h = h[1] / h[0];
                        }
                        w = e[2] || parseInt(PVI.DIV.style.width, 10);
                        h = parseInt(w * (h || PVI.CNT.naturalHeight / PVI.CNT.naturalWidth), 10);
                        w += PVI.DBOX["hpb"];
                        h += PVI.DBOX["wpb"];
                    } else {
                        w = PVI.wh.ldrW;
                        h = PVI.wh.ldrH;
                    }
                    let shift = 0;
                    if (rot) {
                        [w, h] = [h, w];
                        shift = (w - h) / 2;
                    }
                    x = (w - PVI.DBOX["wpb"] > winW ? -((PVI.x * (w - winW + 80)) / winW) + 40 : (winW - w) / 2) + shift - PVI.DBOX["ml"];
                    y = (h - PVI.DBOX["hpb"] > winH ? -((PVI.y * (h - winH + 80)) / winH) + 40 : (winH - h) / 2) - shift - PVI.DBOX["mt"] + (PVI.getCapHeight() / 2);
                }
                if (e[2] !== undefined) {
                    w = Math.floor(e[2]);
                    h = Math.ceil(e[3]);
                    if (PVI.fullZm === 2 && !incrementalZoom && x !== null) {
                        const { wpb, hpb, ml, mt } = PVI.DBOX;
                        const boxWidth = w + wpb;
                        const boxHeight = h + hpb;
                        const shift = rot ? (boxHeight - boxWidth) / 2 : 0;
                        const fit = (position, space) =>
                            Math.max(Math.min(position, Math.max(0, space)), Math.min(0, space));
                        x = fit(x + ml - shift, winW - (rot ? boxHeight : boxWidth)) + shift - ml;
                        y = fit(y + mt + shift, winH - (rot ? boxWidth : boxHeight)) - shift - mt;
                    }
                    PVI.BOX.style.width = w + "px";
                    PVI.BOX.style.height = h + "px";
                    PVI.updateCaption(null, w, h);
                }
                if (x !== null) {
                    PVI.BOX.style.left = Math.floor(x) + "px";
                    PVI.BOX.style.top = Math.floor(y) + "px";
                }
                return;
            }
            PVI.setCursorHint(e);
            savePointerPos(e);
            if (PVI.freeze && !isDisabled() && !e[cfg._freezeTriggerEventKey]) return;
            if (PVI.state < 3) {
                if (cfg.hz.delayOnIdle && PVI.fireHide !== 1 && PVI.state < 2) {
                    if (PVI.timers.resolver) clearTimeout(PVI.timers.resolver);
                    clearTimeout(PVI.timers.preview);
                    PVI.timers.preview = setTimeout(PVI.load, cfg.hz.delay);
                }
            } else if (
                ((trg?.IMGS_ || trg === PVI.ROOT || PVI.DIV.contains(trg)) && PVI.TBOX &&
                    (PVI.TBOX.Left > e.pageX || PVI.TBOX.Right < e.pageX || PVI.TBOX.Top > e.pageY || PVI.TBOX.Bottom < e.pageY)
                ) ||
                (!trg?.IMGS_ && trg !== PVI.ROOT && PVI.TRG !== trg && !PVI.DIV.contains(trg))
            )
                PVI.m_over({ relatedTarget: PVI.TRG, clientX: e.clientX, clientY: e.clientY });
            else if (cfg.hz.move && PVI.state > 2 && !PVI.timers.m_move && (PVI.state === 3 || cfg.hz.placement < 2 || cfg.hz.placement > 3))
                PVI.timers.m_move = win.requestAnimationFrame(PVI.m_move_show);
        },

        m_move_show: function () {
            if (PVI.state > 2) PVI.show();
            PVI.timers.m_move = null;
        },

        _preload: function (srcs) {
            if (!Array.isArray(srcs)) {
                if (typeof srcs !== "string") return;
                srcs = [srcs];
            }
            for (var i = 0, lastIdx = srcs.length - 1; i <= lastIdx; ++i) {
                var url = srcs[i];
                var isHDUrl = url[0] === "#";
                if (!((cfg.hz.hiRes && isHDUrl) || (!cfg.hz.hiRes && !isHDUrl))) {
                    if (i !== lastIdx) continue;
                    if (i !== 0) {
                        url = srcs[0];
                        isHDUrl = url[0] === "#";
                    }
                }
                if (isHDUrl) url = url.slice(1);
                if (typeof url !== "string") return;
                if (url.indexOf("&amp;") !== -1) url = url.replace(/&amp;/g, "&");
                new Image().src = url[1] === "/" ? PVI.httpPrepend(url) : url;
                return;
            }
        },

        preload: function (e) {
            if (PVI.state < 0) return;

            if (PVI.preloading) {
                if (!e || e.type !== "DOMNodeInserted") {
                    if (e === false) {
                        delete PVI.preloading;
                        doc.body.removeEventListener("DOMNodeInserted", PVI.preload, true);
                    }
                    return;
                }
            } else {
                e = null;
                PVI.preloading = [];
                doc.body.addEventListener("DOMNodeInserted", PVI.preload, true);
            }
            var nodes = (e && e.target) || doc.body;
            if (
                !nodes ||
                nodes.IMGS_ ||
                nodes.nodeType !== 1 ||
                !(nodes = nodes.querySelectorAll('img[src], :not(img)[style*="background-image"], a[href]')) ||
                !nodes.length
            )
                return;
            nodes = [].slice.call(nodes);
            PVI.preloading = PVI.preloading ? PVI.preloading.concat(nodes) : PVI.preloading;
            nodes = function () {
                var node, src;
                var process_amount = 50;
                var onImgError = function () {
                    this.src = this.IMGS_src_arr.shift().replace(/^#/, "");
                    if (!this.IMGS_src_arr.length) this.onerror = null;
                };
                PVI.resolve_delay = 200;
                while ((node = PVI.preloading.shift())) {
                    if (
                        (node.nodeName.toUpperCase() === "A" && node.childElementCount) ||
                        node.IMGS_c_resolved ||
                        node.IMGS_c ||
                        typeof node.IMGS_caption === "string" ||
                        node.IMGS_thumb
                    )
                        continue;
                    if ((src = PVI.find(node))) {
                        node.IMGS_c_resolved = src;
                        if (Array.isArray(src)) {
                            var i,
                                img = new Image();
                            img.IMGS_src_arr = [];
                            for (i = 0; i < src.length; ++i)
                                if (cfg.hz.hiRes && src[i][0] === "#") img.IMGS_src_arr.push(src[i].slice(1));
                                else if (src[i][0] !== "#") img.IMGS_src_arr.push(src[i]);
                            if (!img.IMGS_src_arr.length) return;
                            img.onerror = onImgError;
                            img.onerror();
                        } else if (typeof src === "string" && !rgxIsSVG.test(src)) new Image().src = src;
                        break;
                    }
                    if (src === null || process_amount-- < 1) break;
                }
                PVI.resolve_delay = 0;
                if (PVI.preloading.length) PVI.timers.preload = setTimeout(nodes, 300);
                else delete PVI.timers.preload;
            };
            if (PVI.timers.preload) {
                clearTimeout(PVI.timers.preload);
                PVI.timers.preload = setTimeout(nodes, 300);
            } else nodes();
        },

        onWinResize: function () {
            viewportDimensions();
            if (PVI.state < 3) return;
            if (!PVI.fullZm) {
                PVI.show();
            } else if (PVI.fullZm === 1) {
                if (PVI.resizeMode) {
                    PVI.resize(PVI.resizeMode);
                } else {
                    PVI.m_move();
                }
            }
        },

        onBlur: function () {
            PVI.setCursorHint(false);
        },


        // handle messages from iframes
        onIframeMessage: function (d) {
            if (d.event) {
                PVI.noteUserActivity();
                const event = {
                    ...d.event,
                    fromIframe: true,
                    preventDefault: () => {},
                    stopPropagation: () => {},
                    stopImmediatePropagation: () => {},
                };
                if (d.shortcutAction) {
                    PVI.runShortcutAction(d.shortcutAction, event);
                } else if (event.type === "keydown" || d.action === "key_action") {
                    PVI.key_action(event);
                } else if (event.type === "mousedown") {
                    onMouseDown(event);
                } else if (event.type === "contextmenu") {
                    onContextMenu(event);
                } else if (event.type === "keyup") {
                    PVI.keyup_modifierTap(event);
                }
                return;
            }

            if (d.message) {
                PVI.showMsg(d.message);
                return;
            }

            if (PVI.fullZm) return;

            if (d.reset) {
                PVI.reset();
                return;
            }

            PVI.create();
            PVI.fireHide = true;
            PVI.TRG = PVI.HLP;
            PVI.resetNode(PVI.TRG);
            if (d.hide) {
                PVI.hide({ target: PVI.TRG, clientX: PVI.DIV.offsetWidth / 2 + cfg.hz.margin, clientY: PVI.DIV.offsetHeight / 2 + cfg.hz.margin });
                return;
            }

            if (d.x) {
                const iRect = {
                    x: (d.x0 - PVI.x0) || 0,
                    y: (d.y0 - PVI.y0) || 0,
                };
                PVI.x = d.x + iRect.x;
                PVI.y = d.y + iRect.y;
                if (d.tbox) {
                    PVI.TBOX = {
                        left: d.tbox.left + iRect.x,
                        right: d.tbox.right + iRect.x,
                        top: d.tbox.top + iRect.y,
                        bottom: d.tbox.bottom + iRect.y,
                    }
                }
            }

            if (typeof d.msg === "string") {
                PVI.show(d.msg);
                return;
            }

            if (!d.src) return;
            PVI.TRG.IMGS_caption = d.caption;
            if (d.album) {
                PVI.TRG.IMGS_album = d.album.id;
                if (!PVI.stack[d.album.id]) PVI.stack[d.album.id] = d.album.list;
                d.album = "" + PVI.stack[d.album.id][0];
            }
            if (d.thumb && d.thumb[0]) {
                PVI.TRG.IMGS_thumb = d.thumb[0];
                PVI.TRG.IMGS_thumb_ok = d.thumb[1];
            }
            if (d.album) PVI.album(d.album);
            else PVI.set(d.src);
        },

        onMessage: async function (d) {
            if (!d) return;
            if (d.cmd === "resolved") {
                var trg = PVI.resolving[d.id] || PVI.TRG;
                var rule = cfg.sieve[d.params.rule.id];
                delete PVI.resolving[d.id];
                if (!d.return_url) PVI.create();
                if (!d.cache && (d.m === true || d.params.rule.skip_resolve)) {
                    try {
                        if (rule.res === 1 && typeof d.params.rule.req_res === "string") {
                            const AsyncFunction = (async function() {}).constructor;
                            const debug = cfg.hz.debugRules ? `debugger; /* ${d.params.rule.id}: ${cfg.sieve[d.params.rule.id]?.name} */\n` : "";
                            try {
                                // TODO: this async translation and all related code can be removed when
                                // XMLHttpRequest is replaced with fetch in all rules
                                const asyncCode = await transformToAsync(d.params.rule.req_res);
                                rule.res = AsyncFunction("$", `${debug}${asyncCode}`);
                            } catch (ex) {
                                if (cfg.hz.debugRules) PVI.showMsg("❓ " + ex.message);
                                rule.res = AsyncFunction("$", `${debug}${d.params.rule.req_res}`);
                            }
                        }
                        PVI.node = trg;
                        d.m = await rule.res.call(PVI, d.params);

                        if (trg !== PVI.TRG) return;

                        if (PVI.CNT.filename && trg) {
                            trg.IMGS_filename = PVI.CNT.filename;
                        }

                    } catch (ex) {
                        if (cfg.hz.debugRules) PVI.showMsg("❌ " + ex.message);
                        console.error(cfg.app?.name + ": [rule " + d.params.rule.id + "] " + ex.message);
                        if (!d.return_url && trg === PVI.TRG) PVI.show("R_js");
                        return 1;
                    }

                    if (trg?.IMGS_ext_data &&
                        (typeof d.m === "string" && d.m.trim().toLowerCase() === "imagus://extension" ||
                        typeof d.m?.loop === "string" && d.m.loop.trim().toLowerCase() === "imagus://extension"))
                    {
                        // prevent Extension rule from executing on Videojs item
                        const ext = PVI.parseExtensionItem(trg.IMGS_ext_data);
                        if (ext) {
                            d.m = ext;
                            d.noloop = true;
                        }
                    }
                    if (d.params.url) d.params.url = d.params.url.join("");
                }
                if (d.m && !Array.isArray(d.m) && typeof d.m === "object")
                    if (d.m[""]) {
                        if (typeof d.m.idx === "number") d.idx = d.m.idx + 1;
                        d.m = d.m[""];
                    } else if (typeof d.m.loop === "string") {
                        d.loop = true;
                        d.m = d.m.loop;
                    }
                if (Array.isArray(d.m))
                    if (d.m.length) {
                        if (Array.isArray(d.m[0])) {
                            d.m.forEach(function (el) {
                                if (Array.isArray(el[0]) && el[0].length === 1) el[0] = el[0][0];
                            });
                            if (d.m.length > 1) {
                                trg.IMGS_album = d.params.url;
                                if (PVI.stack[d.params.url]) {
                                    d.m = PVI.stack[d.params.url];
                                    d.m = d.m[d.m[0]];
                                } else {
                                    d.idx = Math.max(1, Math.min(d.idx, d.m.length)) || 1;
                                    d.m.unshift(d.idx);
                                    PVI.stack[d.params.url] = d.m;
                                    d.m = d.m[d.idx];
                                    d.idx += "";
                                }
                            } else d.m = d.m[0];
                        }
                        if (cfg.hz.capText && d.m[0]) {
                            if (d.m[1]) PVI.prepareCaption(trg, d.m[1]);
                            else if (/* cfg.hz.capLinkText && */ trg.IMGS_caption) d.m[1] = trg.IMGS_caption;
                        } else if (d.m[0] && d.m[1]) {
                            PVI.prepareCaption(trg, d.m[1]);
                        }
                        if (d.m[3]) {
                            trg.IMGS_filename = d.m[3];
                        }
                        d.m = d.m[0];
                    } else d.m = null;
                else if (typeof d.m !== "object" && typeof d.m !== "string") d.m = false;
                if (d.m) {
                    if (
                        !d.noloop &&
                        !trg.IMGS_album &&
                        typeof d.m === "string" &&
                        (d.loop || (rule.loop && rule.loop & (d.params.rule.loop_param === "img" ? 2 : 1)))
                    ) {
                        d.m = PVI.find({ href: d.m, IMGS_TRG: trg });
                        if (d.m === null || d.m === 1) return d.m;
                        else if (d.m === false) {
                            if (!d.return_url) PVI.show("R_res");
                            return d.m;
                        }
                    }
                    if (d.return_url) return d.m;
                    if (trg === PVI.TRG)
                        if (trg.IMGS_album) PVI.album(d.idx || "1");
                        else PVI.set(d.m);
                    else {
                        if (cfg.hz.preload > 1 || PVI.preloading) PVI._preload(d.m);
                        trg.IMGS_c_resolved = d.m;
                    }
                } else if (d.return_url) {
                    delete PVI.TRG.IMGS_c_resolved;
                    return d.m;
                } else if (trg === PVI.TRG) {
                    if (trg.IMGS_fallback_zoom) {
                        PVI.set(trg.IMGS_fallback_zoom);
                        delete trg.IMGS_fallback_zoom;
                        return;
                    }
                    if (d.m === false) {
                        PVI.m_over({ relatedTarget: trg });
                        trg.IMGS_c = true;
                        delete trg.IMGS_c_resolved;
                    } else PVI.show("R_res");
                }

            } else if (d.cmd === "ignore_element") {
                let url = PVI.find(PVI.TRG || PVI.contextEvent.target, PVI.contextEvent.clientX, PVI.contextEvent.clientY, true);
                if (!url) {
                    window.alert(_("CANNOT_FIND_URL"));
                    return;
                }
                url = window.prompt(_("ADD_TO_IGNORE_LIST"), `!:${url}`);
                const grant = /(!{1,2}):(.+)/.exec(url);
                if (!grant) return;

                Port.send({
                    cmd: "ignore_url",
                    grantString: url,
                });

                cfg.grantUrls ||= [];
                cfg.grantUrls.push({ op: grant[1], url: grant[2] });
                PVI.resetNode(PVI.contextEvent.target || PVI.TRG);

            } else if (d.cmd === "reinit") {
                PVI.reset();
                PVI.resetNode(document);
                PVI.resetExtension();
                PVI.stack = {};
                PVI.init(null, true);
                window.addEventListener("mousemove", PVI.onInitMouseMove, true);

            } else if (d.cmd === "hello") {
                PVI.init(null, true);
                PVI.init(d);

            } else if (d.cmd === "disable") {
                if (PVI.state !== -1) {
                    PVI.reset();
                    PVI.setState(-1, true);
                }

            } else if (d.cmd === "enable") {
                if (PVI.state === -1) {
                    PVI.setState(0, true);
                }

            } else if (d.cmd === "download") {
                download(d);

            } else if (d.cmd === "download_done") {
                PVI.showMsg(_("DOWNLOAD_DONE"));

            } else if (d.cmd === "download_failed") {
                PVI.showMsg(_("DOWNLOAD_FAILED"));

            } else if (d.cmd === "new_frame") {
                chrome.runtime.sendMessage({ cmd: "to_frame", frameId: d.frameId, state: PVI.state, fullZm: PVI.fullZm });

            } else if (d.cmd === "from_frame") {
                PVI.onIframeMessage?.(d);

            } else if (d.cmd === "to_frame") {
                if (!PVI.iFrame) return;
                if (d.reset) {
                    PVI.reset(undefined, undefined, false);
                    return;
                }
                if (d.state !== undefined) PVI.setState(d.state, true);
                if (d.fullZm) PVI.fzEnable();
                else if (d.fullZm === false) PVI.fzDisable();
            }
        },

        resetExtension: function () {
            if (!PVI.EXTENSION) return;
            PVI.EXTENSION = undefined;
            for (const k of Object.keys(PVI)) {
                if (k.endsWith("_original") && typeof PVI[k] === "function") {
                    const originalKey = k.slice(0, -9);
                    if (typeof PVI[originalKey] === "function") {
                        PVI[originalKey] = PVI[k];
                        delete PVI[k];
                    }
                }
            }
        },

        init: function (e, deinit) {
            if (deinit) {
                PVI.reset();
                PVI.setState(0, true);
                if (PVI.ROOT) {
                    doc.documentElement.removeChild(PVI.ROOT);
                    PVI.ROOT = PVI.BOX = PVI.DIV = PVI.LDR = PVI.HVR = PVI.CNT = PVI.VID = PVI.VIDEOJS = PVI.IMG = PVI.CAP = PVI.TRG = PVI.CUR =
                        PVI.PREVIEW = PVI.POSTVIEW = null;
                }
                PVI.lastScrollTRG = null;
            } else {
                if (e !== undefined) {
                    if (!e) {
                        PVI.initOnMouseMoveEnd();
                        return;
                    }
                    cfg = e.prefs;
                    if (cfg && !isDisabled() && cfg.hz.actTrigger === "0") cfg = null;
                    if (e.disabled) {
                        PVI.setState(-1, true);
                    }
                    PVI.freeze = !isDisabled();
                    cfg._freezeTriggerEventKey = cfg.hz.actTrigger.toLowerCase() + "Key";
                    PVI.convertSieveRegexes();
                    PVI.loadKeymap();
                    var pageLoaded = function () {
                        doc.removeEventListener("DOMContentLoaded", pageLoaded);
                        if (doc.body) doc.body.IMGS_c = true;
                        if (cfg.hz.preload === 3) PVI.preload();
                        PVI.create();
                    };
                    if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", pageLoaded);
                    else pageLoaded();
                } else if (!cfg?.sieve) {
                    PVI.initOnMouseMoveEnd();
                    return;
                }
                viewportDimensions();
                Port.listen(PVI.onMessage);
            }
            e = (deinit ? "remove" : "add") + "EventListener";
            doc[e]("wheel", PVI.onPageScroll, { capture: true, passive: true });
            if (!PVI.iFrame) {
                doc.documentElement[e]("mouseleave", PVI.m_leave, false);
                doc[e]("mouseleave", PVI.m_leave, false);
            }
            doc[e]("visibilitychange", PVI.onVisibilityChange, true);
            win[e]("blur", PVI.onBlur, true);
            win[e]("contextmenu", onContextMenu, true);
            win[e]("mouseover", PVI.m_over, true);
            win[e]("mousedown", onMouseDown, true);
            win[e]("mouseup", releaseFreeze, true);
            win[e]("dragend", releaseFreeze, true);
            if (!PVI.iFrame) win[e]("resize", PVI.onWinResize);
            PVI.initOnMouseMoveEnd(!!PVI.capturedMoveEvent);
            if (!win.MutationObserver) {
                PVI.attrObserver = null;
                return;
            }
            PVI.onAttrChange = null;
            if (PVI.mutObserver) {
                PVI.mutObserver.disconnect();
                PVI.mutObserver = null;
            }
            if (deinit) return;

            PVI.mutObserver = new win.MutationObserver(function (muts) {
                var i = muts.length;
                while (i--) {
                    var m = muts[i];
                    var trg = m.target;
                    var attr = m.attributeName;
                    notTRG: if (trg !== PVI.TRG) {
                        if (PVI.TRG) if (trg.contains(PVI.TRG) || PVI.TRG.contains(trg)) break notTRG;
                        PVI.attrObserver(trg, attr === "style", m.oldValue);
                        continue;
                    }
                    if (attr === "title" || attr === "alt") {
                        if (trg[attr] === "") continue;
                    } else if (attr === "style") {
                        var bgImg = trg.style.backgroundImage;
                        if (!bgImg) continue;
                        if (m.oldValue.indexOf(bgImg) !== -1) continue;
                    }
                    PVI.nodeToReset = trg;
                }
            });
            PVI.mutObserverConf = { attributes: true, attributeOldValue: true, attributeFilter: ["href", "src", "style", "alt", "title"] };
        },

        capturedMoveEvent: null,
        onInitMouseMove: function (e) {
            if (PVI.state < 0) return;
            if (PVI.capturedMoveEvent) {
                PVI.capturedMoveEvent = e;
                return;
            }
            PVI.capturedMoveEvent = e;
            Port.listen(PVI.onMessage);
            Port.send({ cmd: "hello" }, PVI.onMessage);
        },

        initOnMouseMoveEnd: function (triggerMouseover) {
            window.removeEventListener("mousemove", PVI.onInitMouseMove, true);
            if (cfg && triggerMouseover && (!PVI.x || PVI.state !== null)) PVI.m_over(PVI.capturedMoveEvent);
            delete PVI.capturedMoveEvent;
        },
    };

    window.addEventListener("mousemove", PVI.onInitMouseMove, true);
    // input anywhere in the page counts as activity, so these go ahead of the shortcut handler, which
    // keeps the keys it handles from reaching later listeners; input in an iframe arrives through
    // onIframeMessage
    if (!PVI.iFrame) {
        for (const type of ["pointermove", "pointerdown", "wheel", "keydown", "resize"]) {
            window.addEventListener(type, PVI.noteUserActivity, { capture: true, passive: true });
        }
    }
    window.addEventListener("keydown", PVI.key_action, { capture: !PVI.iFrame });
    window.addEventListener("keyup", PVI.key_action, { capture: !PVI.iFrame });
})(window, document);
