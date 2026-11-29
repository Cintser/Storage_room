(function() {
    if (window.__lyMainWorld) return;
    window.__lyMainWorld = true;
    const ATTR = "data-ly-json";
    const ATTR_UP = "data-ly-up";
    function pickData(el) {
        if (!el) return null;
        const cands = [ el.data, el.__data ];
        const shadow = el.shadowRoot;
        if (shadow) {
            const inner = shadow.querySelector("bili-comment-renderer");
            if (inner) cands.push(inner.data, inner.__data);
            const staged = shadow.querySelector("bili-comment-staged-renderer");
            if (staged) cands.push(staged.data, staged.__data);
        }
        for (const d of cands) {
            if (d && d.member && (d.rpid || d.rpid_str)) return d;
        }
        return null;
    }
    function pack(d, isReply) {
        const m = d.member || {};
        return {
            i: String(d.rpid_str || d.rpid),
            r: isReply ? 1 : 0,
            m: String(m.mid || d.mid_str || d.mid || ""),
            u: m.uname || "",
            a: m.avatar || "",
            s: m.sign || "",
            l: m.level_info && m.level_info.current_level || 0,
            v: m.official_verify ? m.official_verify.type : -1,
            p: m.vip && m.vip.vipStatus || 0,
            t: String(d.content && d.content.message || "").slice(0, 320)
        };
    }
    function stampBox(box, isReply) {
        const d = pickData(box);
        if (!d) return 0;
        const p = pack(d, isReply);
        if (!p.i || !p.m) return 0;
        const s = encodeURIComponent(JSON.stringify(p));
        if (box.getAttribute(ATTR) !== s) box.setAttribute(ATTR, s);
        const shadow = box.shadowRoot;
        if (shadow) {
            for (const cr of shadow.querySelectorAll("bili-comment-renderer")) {
                if (cr.getAttribute(ATTR) !== s) cr.setAttribute(ATTR, s);
            }
        }
        return 1;
    }
    function upMid() {
        try {
            const s = window.__INITIAL_STATE__;
            return String(s && (s.videoData && s.videoData.owner && s.videoData.owner.mid || s.upInfo && s.upInfo.mid || s.mediaInfo && s.mediaInfo.up_info && s.mediaInfo.up_info.mid) || "");
        } catch (e) {
            return "";
        }
    }
    function scan() {
        for (const bc of document.querySelectorAll("bili-comments")) {
            const root = bc.shadowRoot;
            if (!root) continue;
            for (const th of root.querySelectorAll("bili-comment-thread-renderer")) {
                stampBox(th, false);
                const rep = th.shadowRoot && th.shadowRoot.querySelector("bili-comment-replies-renderer");
                if (rep && rep.shadowRoot) {
                    for (const r of rep.shadowRoot.querySelectorAll("bili-comment-reply-renderer")) {
                        stampBox(r, true);
                    }
                }
            }
        }
        const up = upMid();
        const doc = document.documentElement;
        if (up && doc.getAttribute(ATTR_UP) !== up) doc.setAttribute(ATTR_UP, up);
    }
    let timer = 0;
    function schedule(delay = 300) {
        if (timer) return;
        timer = setTimeout(() => {
            timer = 0;
            try {
                scan();
            } catch (e) {}
        }, delay);
    }
    setInterval(schedule, 900);
    const fast = () => schedule(50);
    for (const tag of [ "bili-comment-thread-renderer", "bili-comment-reply-renderer", "bili-comment-renderer" ]) {
        customElements.whenDefined(tag).then(() => {
            const proto = customElements.get(tag).prototype;
            for (const fn of [ "connectedCallback", "updated" ]) {
                const orig = proto[fn];
                if (typeof orig !== "function" || orig.__ly) continue;
                const wrapped = function() {
                    const r = orig.apply(this, arguments);
                    fast();
                    return r;
                };
                wrapped.__ly = true;
                proto[fn] = wrapped;
            }
        });
    }
    document.addEventListener("scroll", schedule, {
        passive: true,
        capture: true
    });
})();