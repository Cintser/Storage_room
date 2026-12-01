(() => {
    "use strict";
    if (window.__BRH_LOADED__) return;
    window.__BRH_LOADED__ = true;
    const LG = (...a) => {
        if (window.__BRH_DEBUG__) console.log("%c[BRH]", "color:#00aeec", ...a);
    };
    const DEFAULTS = {
        enabled: true,
        fishMode: true,
        netMode: "off",
        threshold: 60,
        showScore: true,
        blockBan: false,
        reason: "无关内容刷屏",
        detail: "人机内容高度重复/无意义评论泛滥",
        autoSubmit: false
    };
    let SETTINGS = {
        ...DEFAULTS
    };
    const UI = {
        btnText: "举报",
        btnTitle: "一键填写举报：按你的设置自动选中举报理由并填写描述；提交默认由你自己点",
        harpoonTitle: "鱼叉：按你的设置自动选中举报理由并填写描述；提交默认由你自己点",
        scanInterval: 1200
    };
    const HARPOON_SVG = '<svg class="ly-ico" viewBox="0 0 14 14" width="13" height="13" aria-hidden="true">' + '<path d="M2 1.6v3.1a4.6 4.6 0 0 0 4.6 4.6M12 1.6v3.1A4.6 4.6 0 0 1 7.4 9.3" ' + 'fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/>' + '<path d="M7 1.2v8.4M7 9.6v3.2" fill="none" stroke="currentColor" ' + 'stroke-width="1.35" stroke-linecap="round"/>' + '<path d="M5.6 11.2 7 12.9l1.4-1.7" fill="none" stroke="currentColor" ' + 'stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>' + "</svg>";
    let resolveSettingsReady;
    const settingsReady = new Promise(r => resolveSettingsReady = r);
    (function initSettings() {
        try {
            if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) {
                resolveSettingsReady();
                return;
            }
            chrome.storage.local.get(DEFAULTS, v => {
                if (v && typeof v === "object") SETTINGS = {
                    ...DEFAULTS,
                    ...v
                };
                LG("settings loaded", SETTINGS);
                resolveSettingsReady();
            });
            chrome.storage.onChanged.addListener((changes, area) => {
                if (area !== "local") return;
                for (const k of Object.keys(DEFAULTS)) {
                    if (k in changes) SETTINGS[k] = changes[k].newValue;
                }
                LG("settings changed", SETTINGS);
                if ("enabled" in changes) {
                    if (changes.enabled.newValue) setTimeout(rescanAll, 60); else {
                        removeAllButtons();
                        restoreAll();
                    }
                }
                if ("fishMode" in changes || "threshold" in changes || "showScore" in changes || "netMode" in changes) {
                    if ("threshold" in changes) {
                        judgeAll();
                        clearBadges();
                    }
                    if ("fishMode" in changes || "showScore" in changes) removeAllButtons();
                    if ("netMode" in changes) {
                        if (changes.netMode.newValue === "panel") openNet(); else closeNet();
                    }
                    setTimeout(() => {
                        applyFishFilter();
                        scanAndInject();
                    }, 60);
                }
            });
        } catch (e) {
            LG("settings init failed", e);
            resolveSettingsReady();
        }
    })();
    function reasonCandidates() {
        const r = String(SETTINGS.reason || "").trim();
        const out = [];
        if (r) out.push(r);
        if (/刷屏/.test(r) && r !== "刷屏") out.push("刷屏");
        if (/无关/.test(r) && r !== "无关内容") out.push("无关内容");
        if (/广告/.test(r) && r !== "垃圾广告") out.push("垃圾广告");
        return out.filter(Boolean);
    }
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    function isVisible(el) {
        if (!el || !el.isConnected) return false;
        if (!(el instanceof Element) && !el.nodeType) return false;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        const cs = getComputedStyle(el);
        if (cs.visibility === "hidden" || cs.display === "none") return false;
        if (Number(cs.opacity) <= .05) return false;
        return true;
    }
    function fireClick(el) {
        if (!el) return;
        const base = {
            bubbles: true,
            cancelable: true,
            view: window,
            button: 0
        };
        const rect = el.getBoundingClientRect();
        const cx = Math.round(rect.left + rect.width / 2) || 0;
        const cy = Math.round(rect.top + rect.height / 2) || 0;
        const ptr = {
            ...base,
            clientX: cx,
            clientY: cy,
            pointerId: 1,
            isPrimary: true
        };
        const seq = [ [ "pointerdown", PointerEvent ], [ "mousedown", MouseEvent ], [ "pointerup", PointerEvent ], [ "mouseup", MouseEvent ], [ "click", MouseEvent ] ];
        for (const [type, Ctor] of seq) {
            try {
                el.dispatchEvent(Ctor ? new Ctor(type, ptr) : new MouseEvent(type, ptr));
            } catch (_) {}
        }
    }
    function setNativeValue(el, value) {
        try {
            el.focus && el.focus();
            if (el.isContentEditable) {
                el.textContent = value;
                el.dispatchEvent(new InputEvent("input", {
                    bubbles: true,
                    data: value
                }));
                el.dispatchEvent(new Event("change", {
                    bubbles: true
                }));
                return true;
            }
            const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLInputElement ? HTMLInputElement.prototype : null;
            const setter = proto && Object.getOwnPropertyDescriptor(proto, "value").set;
            if (setter) setter.call(el, value); else el.value = value;
            el.dispatchEvent(new InputEvent("input", {
                bubbles: true,
                data: value
            }));
            el.dispatchEvent(new Event("change", {
                bubbles: true
            }));
            el.dispatchEvent(new Event("blur", {
                bubbles: true
            }));
            return true;
        } catch (e) {
            LG("setNativeValue failed", e);
            return false;
        }
    }
    let rootsCache = {
        at: 0,
        roots: []
    };
    function getAllRoots() {
        const now = performance.now();
        if (now - rootsCache.at < 800) return rootsCache.roots;
        const roots = [];
        const visit = (r, depth) => {
            if (!r || depth > 8) return;
            roots.push(r);
            let els = [];
            try {
                els = r.querySelectorAll("*");
            } catch (_) {
                return;
            }
            for (const el of els) {
                if (el.shadowRoot) visit(el.shadowRoot, depth + 1);
            }
        };
        visit(document, 0);
        rootsCache = {
            at: now,
            roots: roots
        };
        return roots;
    }
    function walkText(root, cb) {
        const visited = new Set;
        const visit = (r, depth) => {
            if (!r || depth > 6 || visited.has(r)) return;
            visited.add(r);
            let walker;
            try {
                walker = document.createTreeWalker(r, NodeFilter.SHOW_TEXT, null);
            } catch (_) {
                return;
            }
            let n;
            let guard = 0;
            while (n = walker.nextNode()) {
                if (++guard > 2e4) break;
                if (n.nodeValue && n.nodeValue.trim()) cb(n);
            }
            let els = [];
            try {
                els = r.querySelectorAll("*");
            } catch (_) {}
            for (const el of els) {
                if (el.shadowRoot) visit(el.shadowRoot, depth + 1);
            }
        };
        visit(root, 0);
        if (root && root.nodeType === Node.ELEMENT_NODE && root.shadowRoot) {
            visit(root.shadowRoot, 0);
        }
    }
    function deepQuery(root, selector, maxDepth = 4) {
        const out = [];
        const visited = new Set;
        const visit = (r, depth) => {
            if (!r || depth > maxDepth || visited.has(r)) return;
            visited.add(r);
            try {
                out.push(...r.querySelectorAll(selector));
            } catch (_) {}
            let els = [];
            try {
                els = r.querySelectorAll("*");
            } catch (_) {}
            for (const el of els) {
                if (el.shadowRoot) visit(el.shadowRoot, depth + 1);
            }
        };
        visit(root, 0);
        if (root && root.nodeType === Node.ELEMENT_NODE && root.shadowRoot) {
            visit(root.shadowRoot, 0);
        }
        return out;
    }
    function clickableAncestor(start, maxTextLen = 40) {
        let cur = start;
        for (let i = 0; i < 6 && cur; i++) {
            if (cur.closest && cur.closest("[data-brh]")) return null;
            const tag = cur.tagName;
            const role = cur.getAttribute && cur.getAttribute("role");
            const tagHit = [ "LABEL", "LI", "A", "BUTTON", "SUMMARY" ].includes(tag);
            const roleHit = role && [ "radio", "option", "button", "menuitem", "checkbox", "tab" ].includes(role);
            let pointerHit = false;
            try {
                pointerHit = getComputedStyle(cur).cursor === "pointer";
            } catch (_) {}
            const textLen = ((cur.textContent || "").trim() || "").length;
            if ((tagHit || roleHit || pointerHit) && textLen <= maxTextLen) return cur;
            cur = cur.parentElement;
        }
        return null;
    }
    function findByText(root, label, maxTextLen = 40) {
        const want = String(label).replace(/\s+/g, "");
        if (!want) return null;
        let exact = null;
        let loose = null;
        walkText(root, node => {
            if (exact) return;
            const t = (node.nodeValue || "").replace(/\s+/g, "");
            if (!t || t.length > 24) return;
            const el = clickableAncestor(node.parentElement, maxTextLen);
            if (!el || !isVisible(el)) return;
            if (t === want) exact = el; else if (!loose && t.includes(want)) loose = el;
        });
        return exact || loose;
    }
    const CSS_TEXT = `\n.brh-btn{\n  display:inline-flex;align-items:center;gap:3px;\n  margin-left:8px;padding:1px 7px;\n  font-size:12px;line-height:18px;font-family:inherit;\n  color:#00aeec;background:rgba(0,174,236,.08);\n  border:1px solid rgba(0,174,236,.35);border-radius:10px;\n  cursor:pointer;user-select:none;white-space:nowrap;vertical-align:middle;\n  transition:background .15s,color .15s,border-color .15s;\n}\n.brh-btn:hover{background:rgba(0,174,236,.16);border-color:#00aeec;}\n.brh-btn[data-state="working"]{color:#9499a0;background:#f1f2f3;border-color:#e3e5e7;cursor:progress;}\n.brh-btn[data-state="done"]{color:#1f9f72;background:rgba(47,179,124,.10);border-color:rgba(47,179,124,.45);}\n.brh-btn[data-state="fail"]{color:#e84b7a;background:rgba(255,102,153,.10);border-color:rgba(255,102,153,.45);}\n@keyframes brh-pulse{\n  0%,100%{box-shadow:0 0 0 0 rgba(0,174,236,.55);}\n  50%{box-shadow:0 0 0 7px rgba(0,174,236,0);}\n}\n.brh-submit-hint{\n  animation:brh-pulse 1.1s ease-in-out infinite !important;\n  outline:2px solid #00aeec !important;outline-offset:2px;border-radius:4px;\n}\n.brh-toast{\n  position:fixed;left:50%;bottom:72px;transform:translateX(-50%);\n  z-index:2147483647;max-width:min(580px,88vw);\n  padding:10px 16px;border-radius:8px;\n  background:rgba(24,25,28,.93);color:#fff;\n  font-size:13px;line-height:1.65;box-shadow:0 8px 28px rgba(0,0,0,.3);\n  pointer-events:none;font-family:inherit;\n}\n.brh-btn .ly-ico{display:block;flex:none;}\n.brh-btn[data-icon="1"]{padding:2px 7px;}\n.brh-btn[data-fish="1"]{color:#ff5d8a;background:rgba(255,93,138,.10);border-color:rgba(255,93,138,.45);}\n.brh-btn[data-fish="1"]:hover{background:rgba(255,93,138,.20);border-color:#ff5d8a;}\n.ly-bar[data-warn="1"]{background:rgba(190,32,74,.94);}\n.ly-badge{\n  display:inline-flex;align-items:center;gap:3px;\n  margin-left:8px;padding:0 6px;font-size:11px;line-height:17px;\n  font-family:inherit;border-radius:9px;cursor:help;white-space:nowrap;\n  vertical-align:middle;color:#ff5d8a;\n  background:rgba(255,93,138,.10);border:1px solid rgba(255,93,138,.35);\n}\n.ly-badge b{font-weight:600;}\n.ly-bar{\n  position:fixed;right:18px;bottom:18px;z-index:2147483646;\n  display:flex;align-items:center;gap:10px;\n  padding:7px 8px 7px 12px;border-radius:10px;\n  font:12px/1.45 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;\n  color:#fff;background:rgba(24,25,28,.92);\n  box-shadow:0 6px 22px rgba(0,0,0,.28);\n}\n.ly-bar[hidden]{display:none;}\n.ly-bar .ly-t{display:block;color:#fff;}\n.ly-bar .ly-s{display:block;color:#b9bec6;font-size:11px;}\n.ly-bar button{\n  all:unset;cursor:pointer;flex:none;padding:4px 9px;border-radius:6px;\n  font-size:11.5px;color:#fff;background:rgba(255,255,255,.15);\n}\n.ly-bar button:hover{background:rgba(255,255,255,.26);}\n`;
    const styledRoots = new WeakSet;
    function ensureStyle(root) {
        if (!root) return;
        if (styledRoots.has(root)) return;
        try {
            if (root.querySelector && root.querySelector("style[data-brh-style]")) {
                styledRoots.add(root);
                return;
            }
            const target = root.nodeType === Node.DOCUMENT_NODE ? root.head || root.documentElement : root;
            if (!target || !target.appendChild) return;
            const s = document.createElement("style");
            s.setAttribute("data-brh-style", "1");
            s.textContent = CSS_TEXT;
            target.appendChild(s);
            styledRoots.add(root);
        } catch (_) {}
    }
    function rootOf(el) {
        try {
            return el.getRootNode ? el.getRootNode() : document;
        } catch (_) {
            return document;
        }
    }
    let toastTimer = null;
    function toast(msg, ms = 5200) {
        try {
            ensureStyle(document);
            let el = document.getElementById("brh-toast");
            if (!el) {
                el = document.createElement("div");
                el.id = "brh-toast";
                el.className = "brh-toast";
                el.setAttribute("data-brh", "1");
                document.body.appendChild(el);
            }
            el.textContent = msg;
            el.style.display = "block";
            clearTimeout(toastTimer);
            toastTimer = setTimeout(() => {
                el.style.display = "none";
            }, ms);
        } catch (_) {}
    }
    const COMMENT_HOST_SEL = [ "bili-comment-renderer", "bili-comment-reply-renderer", "bili-reply-renderer", ".reply-item", ".sub-reply-item", ".reply-wrap .reply-item" ].join(", ");
    const SHADOW_EXPAND_SEL = [ "bili-comments", "bili-comment-thread-renderer", "bili-comment-renderer", "bili-comment-reply-renderer", "bili-comment-replies-renderer", "bili-replies-renderer", "bili-reply-renderer" ].join(", ");
    function findCommentHosts() {
        const out = [];
        const seen = new Set;
        const visitedRoots = new Set;
        const visit = (root, depth) => {
            if (!root || depth > 6 || visitedRoots.has(root)) return;
            visitedRoots.add(root);
            let hosts = [];
            try {
                hosts = root.querySelectorAll(COMMENT_HOST_SEL);
            } catch (_) {}
            for (const h of hosts) {
                if (!seen.has(h)) {
                    seen.add(h);
                    out.push(h);
                }
            }
            let expandables = [];
            try {
                expandables = root.querySelectorAll(SHADOW_EXPAND_SEL);
            } catch (_) {}
            for (const e of expandables) {
                if (e.shadowRoot) visit(e.shadowRoot, depth + 1);
            }
        };
        visit(document, 0);
        return out;
    }
    const ACTION_SEL = [ "bili-comment-action-buttons-renderer", "#footer", ".footer", ".reply-operation", ".reply-info", '[class*="action-bar"]', '[class*="operation"]' ];
    function findActionContainer(host) {
        const probe = root => {
            if (!root || !root.querySelector) return null;
            for (const sel of ACTION_SEL) {
                let el = null;
                try {
                    el = root.querySelector(sel);
                } catch (_) {}
                if (!el) continue;
                if (el.shadowRoot) {
                    let inner = null;
                    try {
                        inner = el.shadowRoot.querySelector('#footer, .footer, [class*="footer"]');
                    } catch (_) {}
                    return inner || el.shadowRoot;
                }
                return el;
            }
            return null;
        };
        const found = probe(host.shadowRoot) || probe(host);
        if (found) return found;
        const shadow = host.shadowRoot;
        if (shadow) {
            let content = null;
            try {
                content = shadow.querySelector('#content, [class*="content"], [class*="main"], [class*="body"]');
            } catch (_) {}
            if (content && content.parentElement) return content.parentElement;
            return shadow;
        }
        return null;
    }
    const FISH = {
        upMid: "",
        items: new Map(),
        byMid: new Map(),
        accs: new Map(),
        calledOut: new Map(),
        byMidVerdict: new Map(),
        byRpid: new Map(),
        stats: {
            fish: 0,
            hidden: 0,
            hosts: 0
        }
    };
    const avatarKicked = new Set();
    const badged = new WeakMap();
    let bar = null;
    let netBox = null;
    const TH = () => Math.max(20, Math.min(95, Number(SETTINGS.threshold) || 60));
    function readPayload(el) {
        let cur = el;
        for (let i = 0; i < 4 && cur; i++) {
            let raw = null;
            try {
                raw = cur.getAttribute && cur.getAttribute("data-ly-json");
            } catch (_) {}
            if (raw) {
                try {
                    return JSON.parse(decodeURIComponent(raw));
                } catch (_) {}
            }
            let r = null;
            try {
                r = cur.getRootNode && cur.getRootNode();
            } catch (_) {}
            cur = r && r.host ? r.host : cur.parentElement;
        }
        return null;
    }
    function attrHosts() {
        const out = [];
        for (const root of getAllRoots()) {
            let els = [];
            try {
                els = root.querySelectorAll("[data-ly-json]");
            } catch (_) {}
            for (const el of els) out.push(el);
        }
        return out;
    }
    function harvest() {
        const fresh = new Set();
        const hosts = attrHosts();
        for (const el of hosts) {
            const p = readPayload(el);
            if (!p || !p.i || !p.m || FISH.items.has(p.i)) continue;
            fresh.add(p.i);
            FISH.items.set(p.i, {
                rpid: p.i,
                mid: p.m,
                uname: p.u,
                avatar: p.a,
                sign: p.s,
                level: p.l,
                verify: p.v,
                vip: p.p,
                text: p.t,
                isReply: !!p.r
            });
            if (!FISH.byMid.has(p.m)) FISH.byMid.set(p.m, new Set());
            FISH.byMid.get(p.m).add(p.i);
            if (!FISH.accs.has(p.m)) {
                FISH.accs.set(p.m, {
                    mid: p.m,
                    uname: p.u,
                    avatar: p.a,
                    sign: p.s,
                    level: p.l,
                    verify: p.v,
                    vip: p.p
                });
            }
        }
        FISH.stats.hosts = hosts.length;
        const up = document.documentElement.getAttribute("data-ly-up");
        if (up) FISH.upMid = up;
        if (fresh.size) {
            judgeAll();
            kickAvatarChecks();
        }
        return fresh.size;
    }
    function rescanAll() {
        harvest();
        applyFishFilter();
        scanAndInject();
        if (netBox && !netBox.hidden) renderNet();
    }
    function judgeAll() {
        if (!window.DFY) return;
        const list = [...FISH.items.values()];
        FISH.calledOut = DFY.callouts(list);
        for (const [mid, rpids] of FISH.byMid) {
            const acc = FISH.accs.get(mid);
            if (!acc) continue;
            const texts = [];
            let topCount = 0;
            for (const rpid of rpids) {
                const it = FISH.items.get(rpid);
                if (!it) continue;
                texts.push({
                    text: it.text,
                    isReply: it.isReply
                });
                if (!it.isReply) topCount++;
            }
            const v = DFY.judge(acc, texts, {
                upMid: FISH.upMid,
                calledOut: FISH.calledOut.get(mid) || 0,
                topCount: topCount
            });
            const rec = {
                score: v.score,
                level: DFY.levelOf(v.score, TH()),
                reasons: v.reasons
            };
            FISH.byMidVerdict.set(mid, rec);
            for (const rpid of rpids) FISH.byRpid.set(rpid, rec);
        }
    }
    function kickAvatarChecks() {
        if (!window.DFY) return;
        for (const [mid, acc] of FISH.accs) {
            if (acc.avatarBlue != null || !acc.avatar || avatarKicked.has(mid)) continue;
            avatarKicked.add(mid);
            DFY.avatarBlue(acc.avatar).then(b => {
                if (b == null) return;
                acc.avatarBlue = b;
                judgeAll();
                applyFishFilter();
                scanAndInject();
            });
        }
    }
    function clearBadges() {
        for (const root of getAllRoots()) {
            let els = [];
            try {
                els = root.querySelectorAll(".ly-badge");
            } catch (_) {}
            for (const el of els) {
                try {
                    el.remove();
                } catch (_) {}
            }
        }
    }
    function leafOf(host) {
        const tag = host.tagName;
        if (tag === "BILI-COMMENT-THREAD-RENDERER" || tag === "BILI-COMMENT-REPLY-RENDERER") {
            const inner = host.shadowRoot && host.shadowRoot.querySelector("bili-comment-renderer");
            return inner || host;
        }
        return host;
    }
    function hideEl(el) {
        try {
            el.style.setProperty("display", "none", "important");
        } catch (_) {}
    }
    function showEl(el) {
        try {
            el.style.removeProperty("display");
        } catch (_) {}
    }
    function verdictOf(el) {
        const p = readPayload(el);
        return p && p.i ? FISH.byRpid.get(p.i) : null;
    }
    function fishList() {
        const seen = new Set();
        const out = [];
        for (const [rpid, v] of FISH.byRpid) {
            if (v.level !== "fish" || seen.has(rpid)) continue;
            seen.add(rpid);
            out.push({
                rpid: rpid,
                item: FISH.items.get(rpid) || {},
                v: v
            });
        }
        out.sort((a, b) => b.v.score - a.v.score);
        return out;
    }
    function applyFishFilter() {
        if (!SETTINGS.enabled) return;
        harvest();
        if (!SETTINGS.fishMode) clearBadges();
        const hosts = attrHosts();
        const inline = SETTINGS.netMode === "inline" && SETTINGS.fishMode;
        let fish = 0;
        let hidden = 0;
        const counted = new Set();
        for (const host of hosts) {
            const p = readPayload(host);
            if (!p || !p.i) continue;
            const v = FISH.byRpid.get(p.i);
            if (!v) continue;
            const isFish = v.level === "fish";
            const target = leafOf(host);
            if (!target) continue;
            const first = !counted.has(p.i);
            if (first) counted.add(p.i);
            if (inline && !isFish) {
                hideEl(target);
                if (first) hidden++;
            } else {
                showEl(target);
                if (isFish && first) fish++;
            }
            if (isFish) host.setAttribute("data-ly-fish", "1");
            else host.removeAttribute("data-ly-fish");
        }
        FISH.stats.fish = fish;
        FISH.stats.hidden = hidden;
        collapseThreads(inline);
        updateBar();
    }
    function collapseThreads(inline) {
        for (const root of getAllRoots()) {
            let ths = [];
            try {
                ths = root.querySelectorAll("bili-comment-thread-renderer");
            } catch (_) {}
            for (const th of ths) {
                if (!th.shadowRoot) continue;
                const cr = th.shadowRoot.querySelector("bili-comment-renderer");
                if (cr && cr.style.display !== "none") {
                    showEl(th);
                    continue;
                }
                let anyVisible = false;
                const rep = th.shadowRoot.querySelector("bili-comment-replies-renderer");
                if (rep && rep.shadowRoot) {
                    for (const r of rep.shadowRoot.querySelectorAll("bili-comment-reply-renderer")) {
                        const rc = r.shadowRoot && r.shadowRoot.querySelector("bili-comment-renderer");
                        const el = rc || r;
                        if (el.style.display !== "none") {
                            anyVisible = true;
                            break;
                        }
                    }
                }
                if (inline && !anyVisible) hideEl(th);
                else showEl(th);
            }
        }
    }
    function setBarText(t, s) {
        if (!bar) return;
        const a = bar.querySelector(".ly-t");
        const b = bar.querySelector(".ly-s");
        if (a) a.textContent = t;
        if (b) b.textContent = s;
    }
    function netOpen() {
        return !!netBox && !netBox.hidden;
    }
    function updateBar() {
        if (!SETTINGS.enabled || !FISH.stats.hosts || (!SETTINGS.fishMode && SETTINGS.netMode === "off")) {
            if (bar) bar.hidden = true;
            return;
        }
        if (!bar) {
            bar = document.createElement("div");
            bar.className = "ly-bar";
            bar.setAttribute("data-brh", "1");
            bar.innerHTML = '<span><b class="ly-t"></b><span class="ly-s"></span></span>';
            const actBtn = document.createElement("button");
            actBtn.type = "button";
            actBtn.textContent = "打开渔网";
            actBtn.addEventListener("click", () => {
                if (SETTINGS.netMode === "inline") {
                    SETTINGS.netMode = "off";
                    try {
                        chrome.storage.local.set({
                            netMode: "off"
                        });
                    } catch (_) {}
                    applyFishFilter();
                    scanAndInject();
                    return;
                }
                if (netOpen()) closeNet();
                else openNet();
            });
            bar.appendChild(actBtn);
            try {
                ensureStyle(document);
                (document.body || document.documentElement).appendChild(bar);
            } catch (_) {
                bar = null;
                return;
            }
        }
        bar.hidden = false;
        const actBtn = bar.lastElementChild;
        if (actBtn) {
            actBtn.textContent = SETTINGS.netMode === "inline" ? "全部显示" : netOpen() ? "收起渔网" : "打开渔网";
        }
        if (!window.DFY) {
            bar.dataset.warn = "1";
            setBarText("识别引擎没加载", "detector.js 未生效，请重新加载扩展");
            return;
        }
        if (!FISH.items.size) {
            bar.dataset.warn = "1";
            setBarText("没取到账号数据", "评论区结构未识别，判定未生效");
            return;
        }
        bar.dataset.warn = "";
        if (SETTINGS.netMode === "inline") {
            setBarText("渔网 · 已捞 " + FISH.stats.fish + " 条", "屏蔽 " + FISH.stats.hidden + " 条真人");
        } else {
            setBarText("已认出 " + FISH.stats.fish + " 条鱼", "共判定 " + FISH.items.size + " 条");
        }
    }
    function restoreAll() {
        for (const host of attrHosts()) {
            showEl(leafOf(host));
            showEl(host);
            host.removeAttribute("data-ly-fish");
        }
        if (bar) bar.hidden = true;
        closeNet();
    }
    function addBadge(container, v) {
        if (!container || !v || !SETTINGS.showScore || !SETTINGS.fishMode) return;
        const reasons = (v.reasons || []).filter(r => r.w > 0).slice(0, 4).map(r => "+" + r.w + " " + r.why);
        const tip = "肥鱼浓度 " + v.score + "%\n" + (reasons.join("\n") || "没有明显特征");
        const old = badged.get(container);
        if (old && old.isConnected) {
            old.title = tip;
            old.innerHTML = "肥鱼 <b>" + v.score + "%</b>";
            return;
        }
        try {
            if (container.querySelector(".ly-badge")) return;
        } catch (_) {}
        const b = document.createElement("span");
        b.className = "ly-badge";
        b.setAttribute("data-brh", "1");
        b.innerHTML = "肥鱼 <b>" + v.score + "%</b>";
        b.title = tip;
        try {
            container.appendChild(b);
            badged.set(container, b);
        } catch (_) {}
    }
    function hostOf(rpid) {
        for (const host of attrHosts()) {
            const p = readPayload(host);
            if (p && p.i === rpid) return host;
        }
        return null;
    }
    function netCSS() {
        if (document.getElementById("ly-net-style")) return;
        const st = document.createElement("style");
        st.id = "ly-net-style";
        st.textContent = '.ly-net-mask[hidden]{display:none}.ly-net-mask{position:fixed;inset:0;z-index:2147483645;background:rgba(0,0,0,.42);display:flex;align-items:center;justify-content:center;font:14px/1.6 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif}.ly-net{width:min(760px,92vw);max-height:78vh;display:flex;flex-direction:column;background:#fff;color:#18191c;border-radius:14px;box-shadow:0 24px 64px rgba(0,0,0,.3);overflow:hidden}.ly-net-h{display:flex;align-items:center;gap:10px;padding:14px 18px;border-bottom:1px solid #f1f2f3}.ly-net-h b{font-size:15px;font-weight:600}.ly-net-h small{color:#9499a0;font-size:12px}.ly-net-x{margin-left:auto;all:unset;cursor:pointer;padding:4px 10px;border-radius:7px;font-size:12.5px;background:#f4f5f7;color:#61666d}.ly-net-x:hover{background:#eceef0}.ly-net-l{overflow:auto;padding:6px 10px 14px}.ly-row{padding:12px 10px;border-bottom:1px solid #f4f5f7}.ly-row:last-child{border-bottom:0}.ly-row-h{display:flex;align-items:center;gap:8px;margin-bottom:5px}.ly-sc{flex:none;padding:0 7px;border-radius:9px;font-size:11.5px;line-height:19px;color:#ff5d8a;background:rgba(255,93,138,.1);border:1px solid rgba(255,93,138,.35)}.ly-row-h b{font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ly-sub{color:#9499a0;font-size:11.5px;flex:none}.ly-row-t{margin:0 0 6px;font-size:13px;line-height:1.6;color:#33383d;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;white-space:pre-wrap}.ly-row-f{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}.ly-why{font-size:11px;line-height:17px;padding:0 6px;border-radius:8px;color:#61666d;background:#f4f5f7}.ly-row-a{display:flex;gap:8px}.ly-row-a button{all:unset;cursor:pointer;padding:3px 12px;border-radius:7px;font-size:12px;color:#fff;background:#00aeec}.ly-row-a button.ghost{color:#61666d;background:#f4f5f7}.ly-row-a button:hover{filter:brightness(1.06)}.ly-net-e{padding:48px 20px;text-align:center;color:#9499a0;font-size:13px}';
        document.head.appendChild(st);
    }
    function openNet() {
        netCSS();
        if (!netBox) {
            netBox = document.createElement("div");
            netBox.className = "ly-net-mask";
            netBox.setAttribute("data-brh", "1");
            netBox.innerHTML = '<div class="ly-net" role="dialog" aria-label="渔网"><div class="ly-net-h"><b>渔网</b><small class="ly-net-c"></small><button class="ly-net-x" type="button">关闭</button></div><div class="ly-net-l"></div></div>';
            netBox.addEventListener("click", e => {
                if (e.target === netBox) closeNet();
            });
            netBox.querySelector(".ly-net-x").addEventListener("click", closeNet);
            document.addEventListener("keydown", e => {
                if (e.key === "Escape" && netOpen()) closeNet();
            });
            (document.body || document.documentElement).appendChild(netBox);
        }
        netBox.hidden = false;
        renderNet();
        updateBar();
    }
    function closeNet() {
        if (!netBox || netBox.hidden) return;
        netBox.hidden = true;
        updateBar();
    }
    function renderNet() {
        if (!netBox) return;
        const list = netBox.querySelector(".ly-net-l");
        const cnt = netBox.querySelector(".ly-net-c");
        const rows = fishList();
        if (cnt) cnt.textContent = rows.length ? "共 " + rows.length + " 条 · 点「举报」即刻填表" : "本页还没捞到鱼";
        if (!list) return;
        list.textContent = "";
        if (!rows.length) {
            const e = document.createElement("div");
            e.className = "ly-net-e";
            e.textContent = window.DFY ? "本页没有识别到大肥鱼。" : "识别引擎未加载，请重新加载扩展。";
            list.appendChild(e);
            return;
        }
        for (const r of rows) {
            const it = r.item;
            const row = document.createElement("div");
            row.className = "ly-row";
            row.dataset.rpid = r.rpid;
            const h = document.createElement("div");
            h.className = "ly-row-h";
            const sc = document.createElement("span");
            sc.className = "ly-sc";
            sc.textContent = r.v.score + "%";
            const nm = document.createElement("b");
            nm.textContent = it.uname || "未知账号";
            const sub = document.createElement("span");
            sub.className = "ly-sub";
            sub.textContent = "Lv" + (it.level || 0) + (it.isReply ? " · 楼中楼" : "");
            h.append(sc, nm, sub);
            const t = document.createElement("p");
            t.className = "ly-row-t";
            t.textContent = it.text || "（无正文）";
            const f = document.createElement("div");
            f.className = "ly-row-f";
            for (const why of (r.v.reasons || []).filter(x => x.w > 0).slice(0, 3)) {
                const c = document.createElement("span");
                c.className = "ly-why";
                c.textContent = "+" + why.w + " " + why.why;
                f.appendChild(c);
            }
            const a = document.createElement("div");
            a.className = "ly-row-a";
            const fork = document.createElement("button");
            fork.type = "button";
            fork.textContent = "举报";
            fork.addEventListener("click", () => {
                const host = hostOf(r.rpid);
                closeNet();
                if (!host) {
                    toast("这条评论已经不在页面上了");
                    return;
                }
                const container = findActionContainer(host);
                let btn = container && container.querySelector(".brh-btn");
                if (!btn) {
                    btn = makeButton(host, true);
                    try {
                        container && container.appendChild(btn);
                    } catch (_) {}
                }
                setTimeout(() => {
                    try {
                        leafOf(host).scrollIntoView({
                            block: "center",
                            behavior: "smooth"
                        });
                    } catch (_) {}
                    run(host, btn).catch(() => setState(btn, "fail", "出错了"));
                }, 120);
            });
            const loc = document.createElement("button");
            loc.type = "button";
            loc.className = "ghost";
            loc.textContent = "定位";
            loc.addEventListener("click", () => {
                const host = hostOf(r.rpid);
                closeNet();
                if (!host) return;
                const leaf = leafOf(host);
                try {
                    leaf.scrollIntoView({
                        block: "center",
                        behavior: "smooth"
                    });
                    leaf.style.transition = "box-shadow .3s";
                    leaf.style.boxShadow = "0 0 0 3px #ff5d8a";
                    setTimeout(() => {
                        leaf.style.boxShadow = "";
                    }, 1400);
                } catch (_) {}
            });
            a.append(fork, loc);
            row.append(h, t, f, a);
            list.appendChild(row);
        }
    }

    const injected = new WeakMap;
    function makeButton(host, fish) {
        const btn = document.createElement("span");
        btn.className = "brh-btn";
        btn.dataset.brh = "1";
        btn.setAttribute("role", "button");
        btn.setAttribute("tabindex", "0");
        if (SETTINGS.fishMode) {
            btn.dataset.icon = "1";
            btn.innerHTML = HARPOON_SVG;
            btn.title = UI.harpoonTitle;
            if (fish) btn.dataset.fish = "1";
        } else {
            btn.textContent = UI.btnText;
            btn.title = UI.btnTitle;
        }
        const handler = e => {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            run(host, btn).catch(err => {
                LG("run error", err);
                setState(btn, "fail", "出错了");
            });
        };
        btn.addEventListener("click", handler, true);
        btn.addEventListener("keydown", e => {
            if (e.key === "Enter" || e.key === " ") handler(e);
        });
        return btn;
    }
    function setState(btn, state, text) {
        try {
            btn.dataset.state = state || "";
            const next = text || UI.btnText;
            if (btn.dataset.icon === "1") {
                btn.title = next;
                return;
            }
            btn.textContent = next;
        } catch (_) {}
    }
    function containerHasOurButton(container) {
        try {
            return !!(container && container.querySelector && container.querySelector(".brh-btn"));
        } catch (_) {
            return false;
        }
    }
    const liveButtons = new Set;
    function scanAndInject() {
        if (!SETTINGS.enabled) return;
        let hosts = [];
        try {
            harvest();
            hosts = findCommentHosts();
        } catch (_) {
            return;
        }
        for (const host of hosts) {
            const v = verdictOf(host);
            const isFish = !!(v && v.level === "fish");
            if (SETTINGS.fishMode && !isFish) continue;
            if (SETTINGS.netMode === "inline" && v && !isFish) continue;
            const rec = injected.get(host);
            if (rec && rec.btn && rec.btn.isConnected) {
                if (isFish) addBadge(rec.container, v);
                continue;
            }
            const container = findActionContainer(host);
            if (!container) continue;
            if (containerHasOurButton(container)) {
                const existing = container.querySelector(".brh-btn");
                injected.set(host, {
                    btn: existing,
                    container: container
                });
                liveButtons.add(existing);
                if (isFish) addBadge(container, v);
                continue;
            }
            const btn = makeButton(host, isFish);
            try {
                container.appendChild(btn);
            } catch (e) {
                LG("append failed", e);
                continue;
            }
            ensureStyle(container.getRootNode ? container.getRootNode() : rootOf(container));
            injected.set(host, {
                btn: btn,
                container: container
            });
            liveButtons.add(btn);
            LG("injected into", container);
        }
    }
    function removeAllButtons() {
        for (const btn of liveButtons) {
            try {
                btn.remove();
            } catch (_) {}
        }
        liveButtons.clear();
    }
    function findReportEntryInScope(scope) {
        let hit = null;
        walkText(scope, node => {
            if (hit) return;
            const t = (node.nodeValue || "").trim();
            if (!t || t.length > 8) return;
            if (!/举报/.test(t)) return;
            const el = clickableAncestor(node.parentElement, 24);
            if (el && isVisible(el)) hit = el;
        });
        return hit;
    }
    function upOne(el) {
        if (!el) return null;
        if (el.parentElement) return el.parentElement;
        let r = null;
        try {
            r = el.getRootNode && el.getRootNode();
        } catch (_) {}
        return r && r.host ? r.host : null;
    }
    function isInFloatingLayer(el) {
        let cur = el;
        for (let i = 0; i < 12 && cur && cur !== document.body; i++) {
            let cs = null;
            try {
                cs = getComputedStyle(cur);
            } catch (_) {}
            if (cs && (cs.position === "fixed" || cs.position === "absolute")) {
                const z = Number(cs.zIndex) || 0;
                if (z >= 10) return true;
            }
            cur = upOne(cur);
        }
        return false;
    }
    function findReportEntryGlobal() {
        const cands = [];
        for (const root of getAllRoots()) {
            walkText(root, node => {
                const t = (node.nodeValue || "").trim();
                if (!t || t.length > 8 || !/举报/.test(t)) return;
                const el = clickableAncestor(node.parentElement, 24);
                if (!el || !isVisible(el)) return;
                if (!cands.includes(el)) cands.push(el);
            });
        }
        if (!cands.length) return null;
        const floating = cands.filter(isInFloatingLayer);
        const pool = floating.length ? floating : cands;
        return pool[pool.length - 1];
    }
    function actionBarOf(host) {
        const shadow = host.shadowRoot;
        if (shadow) {
            let ab = null;
            try {
                ab = shadow.querySelector("bili-comment-action-buttons-renderer");
            } catch (_) {}
            if (ab) return ab.shadowRoot || ab;
        }
        return shadow || host;
    }
    function findMoreButton(host) {
        let hit = null;
        walkText(host, node => {
            if (hit) return;
            const t = (node.nodeValue || "").trim();
            if (!t) return;
            if (![ "⋯", "…", "...", "···", "更多", "︙", "•••" ].includes(t)) return;
            const el = clickableAncestor(node.parentElement, 12);
            if (el && isVisible(el)) hit = el;
        });
        if (hit) return hit;
        for (const el of deepQuery(host, '[title*="更多"], [aria-label*="更多"], [title*="more"], [aria-label*="more"], [class*="more"]', 3)) {
            if (isVisible(el)) return el;
        }
        const bar = actionBarOf(host);
        if (bar) {
            const cands = [];
            let els = [];
            try {
                els = bar.querySelectorAll('button, [role="button"], a, div, span, svg');
            } catch (_) {}
            for (const el of els) {
                if (!isVisible(el)) continue;
                const r = el.getBoundingClientRect();
                if (r.width > 64 || r.height > 32 || r.width < 6) continue;
                let pointer = false;
                try {
                    pointer = getComputedStyle(el).cursor === "pointer";
                } catch (_) {}
                if (!pointer && el.tagName !== "BUTTON") continue;
                cands.push(el);
            }
            if (cands.length) {
                cands.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
                return cands[cands.length - 1];
            }
        }
        return null;
    }
    async function openReportMenu(host) {
        const direct = findReportEntryInScope(host);
        if (direct) {
            fireClick(direct);
            return true;
        }
        const more = findMoreButton(host);
        if (!more) return false;
        fireClick(more);
        let entry = null;
        for (let i = 0; i < 5 && !entry; i++) {
            await sleep(160);
            entry = findReportEntryInScope(host) || findReportEntryGlobal();
        }
        if (!entry) return false;
        fireClick(entry);
        return true;
    }
    const REPORT_HOST_SEL = [ "bili-comments-popup", "bili-comment-report-form", "bili-comment-report", "bili-dialog", '[class*="report-form"]', '[class*="reportForm"]', '[class*="dialog"]', '[class*="modal"]' ].join(", ");
    function looksLikeReportField(el) {
        const hint = (el.getAttribute("placeholder") || "") + (el.getAttribute("aria-label") || "");
        return /违规|举报|描述|说明|理由|详述/.test(hint);
    }
    function queryAllDeep(selector) {
        const out = [];
        for (const root of getAllRoots()) {
            let els = [];
            try {
                els = root.querySelectorAll(selector);
            } catch (_) {}
            for (const el of els) out.push(el);
        }
        return out;
    }
    function climbToReportBox(anchor) {
        let box = anchor;
        let withOption = null;
        let withOptionAndBtn = null;
        for (let i = 0; i < 12 && box; i++) {
            if (box.querySelector) {
                let opt = false;
                let confirm = false;
                let btn = false;
                try {
                    opt = !!box.querySelector('#option, [id="option"]');
                    confirm = !!box.querySelector("#confirm");
                    btn = !!box.querySelector('button, [role="button"]');
                } catch (_) {}
                if (opt && confirm) return box;
                if (!withOptionAndBtn && opt && btn) withOptionAndBtn = box;
                if (!withOption && opt) withOption = box;
            }
            box = upOne(box);
        }
        return withOptionAndBtn || withOption;
    }
    function findReportDialog() {
        const confirms = queryAllDeep("#confirm, button").filter(el => el.tagName === "BUTTON" && isVisible(el) && /^(确定|提交|确认)/.test((el.textContent || "").trim()));
        for (const c of confirms) {
            const box = climbToReportBox(c);
            if (box) return box;
        }
        const rows = queryAllDeep('#option, [id="option"]').filter(isVisible);
        if (rows.length) {
            const box = climbToReportBox(rows[0]);
            if (box) return box;
        }
        let seeds = [];
        try {
            seeds = [ ...document.querySelectorAll(REPORT_HOST_SEL) ];
        } catch (_) {}
        for (const seed of seeds) {
            for (const ta of deepQuery(seed, "textarea", 6)) {
                if (isVisible(ta)) return climbToReportBox(ta) || ta.parentElement;
            }
        }
        return null;
    }
    function visiblyReachable(el) {
        if (!el || !el.isConnected) return false;
        let cur = el;
        for (let i = 0; i < 8 && cur; i++) {
            let cs = null;
            try {
                cs = getComputedStyle(cur);
            } catch (_) {}
            if (cs && (cs.display === "none" || cs.visibility === "hidden")) return false;
            const r = cur.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) return true;
            cur = upOne(cur);
        }
        return false;
    }
    function collectOptionRows(dialog) {
        let direct = [];
        try {
            direct = dialog.querySelectorAll('#option, [id="option"]');
        } catch (_) {}
        if (direct.length) return [ ...direct ];
        const rows = [];
        const push = el => {
            if (el && !rows.includes(el)) rows.push(el);
        };
        for (const el of deepQuery(dialog, '#option, [id="option"]', 4)) push(el);
        if (!rows.length) {
            for (const el of deepQuery(dialog, '[class*="option"], li', 4)) {
                if (deepQuery(el, 'bili-radio, input[type="radio"], [role="radio"]', 2).length) push(el);
            }
        }
        return rows;
    }
    function rowLabel(row) {
        let nameEl = null;
        try {
            nameEl = row.querySelector('#option-name, [id*="option-name"], [class*="option-name"]');
        } catch (_) {}
        const raw = (nameEl || row).textContent || "";
        return raw.replace(/\s+/g, "").trim();
    }
    function radioInputOf(row) {
        const cands = deepQuery(row, 'input[type="radio"], [role="radio"]', 3);
        return cands.find(el => el.tagName === "INPUT") || null;
    }
    function activateRow(row) {
        const hosts = deepQuery(row, 'bili-radio, input[type="radio"], [role="radio"]', 3);
        const radio = hosts.find(el => el.tagName === "BILI-RADIO") || hosts[0] || null;
        const input = radioInputOf(row);
        fireClick(row);
        if (radio && (!input || !input.checked)) fireClick(radio);
        if (input && !input.checked) fireClick(input);
        if (input && !input.checked) {
            try {
                input.checked = true;
                input.dispatchEvent(new Event("input", {
                    bubbles: true
                }));
                input.dispatchEvent(new Event("change", {
                    bubbles: true
                }));
            } catch (_) {}
        }
        const ok = input ? !!input.checked : false;
        LG("activateRow", {
            label: rowLabel(row),
            checked: ok
        });
        return ok;
    }
    function matchRow(items, want) {
        const key = String(want || "").replace(/\s+/g, "");
        if (!key) return null;
        return items.find(it => it.label === key) || items.find(it => it.label.includes(key)) || null;
    }
    let lastOptionLabels = [];
    async function pickReason(dialog) {
        const deadline = Date.now() + 1200;
        while (Date.now() < deadline) {
            const rows = collectOptionRows(dialog);
            const items = rows.map(row => ({
                row: row,
                label: rowLabel(row)
            })).filter(it => it.label && it.label.length <= 40);
            lastOptionLabels = items.map(i => i.label);
            for (const want of reasonCandidates()) {
                const hit = matchRow(items, want);
                if (!hit) continue;
                LG("picked reason", hit.label);
                try {
                    hit.row.scrollIntoView({
                        block: "center",
                        inline: "nearest"
                    });
                } catch (_) {}
                await sleep(25);
                if (activateRow(hit.row)) return hit.label;
            }
            await sleep(120);
        }
        return null;
    }
    function findTextField(dialog) {
        const all = deepQuery(dialog, 'textarea, input[type="text"], input:not([type]), [contenteditable="true"]', 4).filter(el => isVisible(el) && !el.disabled && !el.readOnly);
        if (!all.length) return null;
        const hint = all.find(el => /补充|说明|理由|描述|详细|违规|详述/.test((el.getAttribute("placeholder") || "") + (el.getAttribute("aria-label") || "")));
        return hint || all[0];
    }
    function fillDetail(field) {
        let value = String(SETTINGS.detail || "");
        const max = Number(field.getAttribute && field.getAttribute("maxlength") || 0);
        if (max > 0 && value.length > max) value = value.slice(0, max);
        const ok = setNativeValue(field, value);
        LG("fillDetail", {
            value: value,
            max: max,
            ok: ok
        });
        return ok ? value : null;
    }
    function findSubmit(dialog) {
        let scope = dialog;
        for (let i = 0; i < 4 && scope; i++) {
            const direct = deepQuery(scope, '#confirm, [class*="confirm"]', 3).filter(el => isVisible(el));
            if (direct.length) return direct[0];
            for (const word of [ "确定", "提交", "确认举报", "确认" ]) {
                let el = null;
                try {
                    el = findByText(scope, word, 12);
                } catch (_) {}
                if (!el) continue;
                if (/取消/.test((el.textContent || "").trim())) continue;
                return el;
            }
            scope = upOne(scope);
        }
        return null;
    }
    async function fillReportForm(dialog) {
        const res = {
            reason: null,
            detail: null
        };
        res.reason = await pickReason(dialog);
        const field = await waitFor(() => {
            const f = findTextField(dialog);
            return f && visiblyReachable(f) ? f : null;
        }, res.reason ? 900 : 250, 60);
        if (field) res.detail = fillDetail(field);
        return res;
    }
    function highlightSubmit(dialog) {
        const el = findSubmit(dialog);
        if (!el) return null;
        try {
            ensureStyle(rootOf(el));
            el.classList.add("brh-submit-hint");
            setTimeout(() => el.classList.remove("brh-submit-hint"), 2e4);
        } catch (_) {}
        return el;
    }
    const AUTO_SUBMIT_DELAY_MS = 200;
    async function run(host, btn) {
        if (!SETTINGS.enabled) return;
        if (btn.dataset.state === "working") return;
        setState(btn, "working", "定位中…");
        await settingsReady;
        let dialog = findReportDialog();
        if (dialog) {
            await doFill(dialog, btn);
            return;
        }
        const opened = await openReportMenu(host);
        if (!opened) {
            setState(btn, "fail", "未找到举报入口");
            toast("没能自动点到这条评论的「举报」入口。请你自己点开举报弹窗 —— 我会自动帮你选好选项、填好描述。");
            armPassive();
            return;
        }
        dialog = await waitFor(() => findReportDialog(), 6e3, 70);
        if (!dialog) {
            setState(btn, "fail", "弹窗未出现");
            toast("举报弹窗没有等到。请手动打开它，我会自动填写。");
            armPassive();
            return;
        }
        doFill(dialog, btn).catch(e => LG("doFill error", e));
    }
    function banBoxIn(root) {
        if (!root) return null;
        const boxes = [];
        const visit = (r, d) => {
            if (!r || d > 6) return;
            try {
                boxes.push(...r.querySelectorAll('input[type="checkbox"]'));
            } catch (_) {}
            let els = [];
            try {
                els = r.querySelectorAll("*");
            } catch (_) {}
            for (const el of els) if (el.shadowRoot) visit(el.shadowRoot, d + 1);
        };
        visit(root, 0);
        if (root.nodeType === 1 && root.shadowRoot) visit(root.shadowRoot, 0);
        for (const cb of boxes) {
            let p = cb.parentElement;
            for (let i = 0; i < 3 && p; i++) {
                const t = (p.textContent || "").replace(/\s+/g, "");
                if (t.includes("拉黑")) return cb;
                p = p.parentElement;
            }
            const lbl = cb.getAttribute && (cb.getAttribute("aria-label") || cb.getAttribute("title"));
            if (lbl && lbl.includes("拉黑")) return cb;
        }
        return null;
    }
    function applyBlock(root) {
        if (!SETTINGS.blockBan) return false;
        const cb = banBoxIn(root || findReportDialog());
        if (!cb) return false;
        if (!cb.checked) {
            try {
                fireClick(cb);
            } catch (_) {}
            if (!cb.checked && cb.parentElement) {
                try {
                    fireClick(cb.parentElement);
                } catch (_) {}
            }
            if (!cb.checked) cb.checked = true;
        }
        return !!cb.checked;
    }

    async function doFill(dialog, btn) {
        const r = await fillReportForm(dialog);
        const banned = applyBlock(dialog);
        const submitEl = highlightSubmit(dialog);
        if (r.reason && r.detail) setState(btn, "done", "已填好 ✓"); else if (r.reason) setState(btn, "done", "已选理由"); else if (r.detail) setState(btn, "done", "已填描述"); else setState(btn, "fail", "未匹配");
        if (SETTINGS.autoSubmit) {
            if (!r.reason) {
                toast("已开启「一键举报」，但这次没能选中举报理由，出于安全已中止提交，请手动核对。");
                return;
            }
            if (!submitEl && !findSubmit(dialog)) {
                toast("已开启「一键举报」，但没找到「确定」按钮，请手动点击。");
                return;
            }
            toast("已填好，正在自动提交…", AUTO_SUBMIT_DELAY_MS + 1500);
            setTimeout(async () => {
                const ret = await commitReport(dialog);
                if (ret.ok) {
                    setState(btn, "done", "已提交 ✓");
                    toast("已自动提交举报：" + r.reason + (ret.via === "click" ? "（点击提交）" : ""));
                } else {
                    setState(btn, "fail", "提交失败");
                    toast("自动提交没有成功，请手动点击「确定」。");
                }
            }, AUTO_SUBMIT_DELAY_MS);
            return;
        }
        if (r.reason && r.detail) {
            toast("已选中「" + r.reason + "」并填好描述 —— 请核对后由你本人点击「确定」。");
        } else if (r.reason) {
            toast("已选中「" + r.reason + "」，但描述框没填进去，请手动补充。");
        } else if (r.detail) {
            const seen = lastOptionLabels.slice(0, 4).join(" / ") || "（未扫描到任何选项）";
            toast("描述已填，但没匹配到「" + SETTINGS.reason + "」。弹窗里的选项是：" + seen + "。请核对设置里的文字，或按 F12 运行 __brh.diagnose()。", 9e3);
        } else {
            toast("没能在弹窗里定位到选项和输入框，请按 F12 运行 __brh.diagnose() 查看识别结果。", 9e3);
        }
    }
    function waitFor(fn, timeout = 4e3, interval = 150) {
        return new Promise(resolve => {
            const started = Date.now();
            const tick = () => {
                let v = null;
                try {
                    v = fn();
                } catch (_) {}
                if (v) return resolve(v);
                if (Date.now() - started > timeout) return resolve(null);
                setTimeout(tick, interval);
            };
            tick();
        });
    }
    let passiveUntil = 0;
    let passiveTimer = null;
    let passiveBusy = false;
    function armPassive() {
        passiveUntil = Date.now() + 9e4;
        if (passiveTimer) return;
        passiveTimer = setInterval(async () => {
            if (Date.now() > passiveUntil) {
                clearInterval(passiveTimer);
                passiveTimer = null;
                return;
            }
            if (document.hidden || passiveBusy || !SETTINGS.enabled) return;
            const d = findReportDialog();
            if (!d || d.dataset.brhFilled) return;
            passiveBusy = true;
            try {
                const r = await fillReportForm(d);
                if (r.reason || r.detail) {
                    d.dataset.brhFilled = String(Date.now());
                    const submitEl = highlightSubmit(d);
                    if (SETTINGS.autoSubmit && r.reason && submitEl) {
                        toast("已自动填写，正在自动提交…", AUTO_SUBMIT_DELAY_MS + 1500);
                        setTimeout(async () => {
                            const ret = await commitReport(d);
                            toast(ret.ok ? "已自动提交举报。" : "自动提交没有成功，请手动点击「确定」。");
                        }, AUTO_SUBMIT_DELAY_MS);
                    } else {
                        toast("已自动填好举报内容，请核对后由你点击「确定」。");
                    }
                }
            } catch (_) {} finally {
                passiveBusy = false;
            }
        }, 1500);
    }
    const SUBMIT_METHOD_NAMES = [ "confirm", "submit", "handleConfirm", "handleSubmit", "onConfirm", "onSubmit", "doSubmit", "reportSubmit" ];
    function vueInstancesOf(root) {
        const out = [];
        const push = el => {
            if (!el || !el.nodeType) return;
            const inst = el.__vueParentComponent || el.__vue__ || null;
            if (inst && !out.includes(inst)) out.push(inst);
        };
        push(root);
        let els = [];
        try {
            els = root.querySelectorAll("*");
        } catch (_) {}
        for (let i = 0; i < els.length && i < 300; i++) push(els[i]);
        return out;
    }
    function callComponentSubmit(dialog) {
        for (const inst of vueInstancesOf(dialog)) {
            const pools = [ inst.exposed, inst.setupState, inst.ctx, inst.proxy ].filter(Boolean);
            for (const pool of pools) {
                for (const name of SUBMIT_METHOD_NAMES) {
                    let fn = null;
                    try {
                        fn = pool[name];
                    } catch (_) {
                        continue;
                    }
                    if (typeof fn !== "function") continue;
                    try {
                        fn.call(pool);
                        LG("component submit via", name);
                        return name;
                    } catch (e) {
                        LG("component submit threw", name, e && e.message);
                    }
                }
            }
        }
        return null;
    }
    function stillOpen(dialog) {
        return !!(dialog && dialog.isConnected && isVisible(dialog));
    }
    async function commitReport(dialog) {
        const via = callComponentSubmit(dialog);
        if (via) {
            const closed = await waitFor(() => stillOpen(dialog) ? null : true, 900, 100);
            if (closed) return {
                ok: true,
                via: via
            };
            LG("component submit no effect, fallback to click");
        }
        const btn = findSubmit(dialog);
        if (!btn) return {
            ok: false,
            via: null
        };
        fireClick(btn);
        const closed = await waitFor(() => stillOpen(dialog) ? null : true, 1200, 100);
        if (closed) return {
            ok: true,
            via: "click"
        };
        return {
            ok: true,
            via: "click-unconfirmed"
        };
    }
    let scanTimer = null;
    function startScanner() {
        if (scanTimer) return;
        rescanAll();
        scanTimer = setInterval(() => {
            if (document.hidden) return;
            rescanAll();
        }, UI.scanInterval);
    }
    let moTimer = null;
    const mo = new MutationObserver(() => {
        clearTimeout(moTimer);
        moTimer = setTimeout(() => {
            rescanAll();
        }, 400);
    });
    function boot() {
        settingsReady.then(startScanner, startScanner);
        try {
            mo.observe(document.body, {
                childList: true,
                subtree: true
            });
        } catch (_) {}
        window.addEventListener("popstate", () => {
            setTimeout(rescanAll, 600);
        });
        const rawPush = history.pushState;
        history.pushState = function(...args) {
            const r = rawPush.apply(this, args);
            setTimeout(rescanAll, 800);
            return r;
        };
    }
    if (document.body) boot(); else document.addEventListener("DOMContentLoaded", boot, {
        once: true
    });
    window.__brh = {
        get settings() {
            return SETTINGS;
        },
        defaults: DEFAULTS,
        scan: scanAndInject,
        findCommentHosts: findCommentHosts,
        findReportDialog: findReportDialog,
        findTextField: findTextField,
        findSubmit: findSubmit,
        pickReason: pickReason,
        commitReport: commitReport,
        setEnabled(on) {
            SETTINGS.enabled = !!on;
            if (SETTINGS.enabled) scanAndInject(); else removeAllButtons();
            return SETTINGS.enabled;
        },
        fill: el => fillReportForm(el || findReportDialog()),
        diagnose() {
            const d = findReportDialog();
            const info = {
                url: location.href,
                dialog: d ? d.tagName + (d.id ? "#" + d.id : "") : null,
                wants: reasonCandidates(),
                rows: [],
                match: null,
                field: null,
                submit: null
            };
            if (d) {
                info.rows = collectOptionRows(d).map(row => ({
                    label: rowLabel(row),
                    hasRadio: deepQuery(row, 'bili-radio, input[type="radio"]', 3).length > 0,
                    reachable: visiblyReachable(row)
                }));
                const items = info.rows.filter(r => r.label).map(r => ({
                    row: null,
                    label: r.label
                }));
                for (const w of info.wants) {
                    const hit = matchRow(items, w);
                    if (hit) {
                        info.match = {
                            want: w,
                            label: hit.label
                        };
                        break;
                    }
                }
                const f = findTextField(d);
                info.field = f ? {
                    tag: f.tagName,
                    placeholder: f.getAttribute("placeholder"),
                    maxlength: f.getAttribute("maxlength")
                } : null;
                const s = findSubmit(d);
                info.submit = s ? {
                    tag: s.tagName,
                    id: s.id,
                    text: (s.textContent || "").trim()
                } : null;
            }
            console.log("%c[BRH 诊断]", "color:#00aeec;font-weight:bold", info);
            if (!d) console.warn("[BRH] 没有识别到举报弹窗，请先打开举报弹窗再运行 diagnose()"); else if (!info.match) console.warn("[BRH] 没能匹配到目标理由，请核对 wants 与 rows[].label");
            return info;
        },
        toast: toast,
        enableLog() {
            window.__BRH_DEBUG__ = true;
        },
        banCheck: root => applyBlock(root),
        ly: {
            get stats() {
                return {
                    fish: FISH.stats.fish,
                    hidden: FISH.stats.hidden,
                    hosts: FISH.stats.hosts,
                    judged: FISH.items.size,
                    accounts: FISH.accs.size,
                    threshold: TH(),
                    fishMode: SETTINGS.fishMode,
                    netMode: SETTINGS.netMode,
                    engine: !!window.DFY
                };
            },
            get verdicts() {
                return [ ...FISH.byMidVerdict.entries() ].map(([mid, v]) => ({
                    mid: mid,
                    name: (FISH.accs.get(mid) || {}).uname || "",
                    score: v.score,
                    level: v.level,
                    reasons: v.reasons
                }));
            },
            mode(on) {
                SETTINGS.fishMode = !!on;
                removeAllButtons();
                rescanAll();
                return SETTINGS.fishMode;
            },
            net(mode) {
                SETTINGS.netMode = mode === "inline" || mode === "panel" ? mode : "off";
                if (SETTINGS.netMode === "panel") openNet();
                else closeNet();
                applyFishFilter();
                scanAndInject();
                return SETTINGS.netMode;
            },
            cfg(patch) {
                Object.assign(SETTINGS, patch || {});
                rescanAll();
                return SETTINGS;
            },
            netOpen: openNet,
            netClose: closeNet,
            netRows: fishList,
            rescan: rescanAll
        }
    };
})();