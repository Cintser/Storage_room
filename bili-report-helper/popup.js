const DEFAULTS = {
    enabled: true,
    fishMode: true,
    netMode: "off",
    threshold: 60,
    showScore: true,
    reason: "无关内容刷屏",
    detail: "人机内容高度重复/无意义评论泛滥",
    autoSubmit: false
};

const $ = id => document.getElementById(id);

function netRadios() {
    return [...document.querySelectorAll('input[name="net"]')];
}

function currentNet() {
    const hit = netRadios().find(r => r.checked);
    return hit ? hit.value : "off";
}

function setNet(v) {
    const val = v === "inline" || v === "panel" ? v : "off";
    for (const r of netRadios()) r.checked = r.value === val;
}

function syncClasses() {
    document.body.classList.toggle("off", !$("enabled").checked);
    document.body.classList.toggle("auto-on", $("autoSubmit").checked);
}

function syncCounter() {
    const el = $("detail");
    const max = Number(el.getAttribute("maxlength")) || 0;
    $("counter").textContent = el.value.length + "/" + max;
    $("counter").style.color = max && el.value.length >= max ? "#e84b7a" : "";
}

function syncThreshold() {
    $("thVal").textContent = $("threshold").value;
}

function status(msg, ok = true) {
    const el = $("status");
    el.textContent = msg;
    el.classList.toggle("err", !ok);
}

function put(patch, msg) {
    chrome.storage.local.set(patch, () => {
        if (chrome.runtime.lastError) {
            status("保存失败：" + chrome.runtime.lastError.message, false);
            return;
        }
        if (msg) status(msg);
    });
}

function render(v) {
    $("enabled").checked = !(v && v.enabled === false);
    $("fishMode").checked = !(v && v.fishMode === false);
    $("showScore").checked = !(v && v.showScore === false);
    setNet(v && v.netMode);
    $("threshold").value = v && v.threshold != null ? v.threshold : DEFAULTS.threshold;
    $("reason").value = v && v.reason || DEFAULTS.reason;
    $("detail").value = v && typeof v.detail === "string" ? v.detail : DEFAULTS.detail;
    $("autoSubmit").checked = !!(v && v.autoSubmit);
    syncClasses();
    syncCounter();
    syncThreshold();
}

chrome.storage.local.get(DEFAULTS, v => {
    render(v);
});

$("enabled").addEventListener("change", () => {
    const on = $("enabled").checked;
    syncClasses();
    put({
        enabled: on
    }, on ? "已启用插件" : "已停用插件");
});

$("fishMode").addEventListener("change", () => {
    const on = $("fishMode").checked;
    put({
        fishMode: on
    }, on ? "只有大肥鱼会挂鱼叉" : "已恢复：每条评论都有举报按钮");
});

for (const r of netRadios()) {
    r.addEventListener("change", () => {
        const val = currentNet();
        const msg = val === "inline" ? "已开启内嵌屏蔽" : val === "panel" ? "已在页面弹出渔网清单" : "渔网已关闭";
        put({
            netMode: val
        }, msg);
    });
}

$("showScore").addEventListener("change", () => {
    put({
        showScore: $("showScore").checked
    }, "已更新");
});

$("threshold").addEventListener("input", syncThreshold);

$("threshold").addEventListener("change", () => {
    put({
        threshold: Number($("threshold").value)
    }, "判定线已更新");
});

$("autoSubmit").addEventListener("change", syncClasses);

$("detail").addEventListener("input", syncCounter);

$("save").addEventListener("click", () => {
    const reason = ($("reason").value || "").trim() || DEFAULTS.reason;
    const detail = $("detail").value.replace(/\s+$/, "").slice(0, 20);
    const autoSubmit = $("autoSubmit").checked;
    const enabled = $("enabled").checked;
    const fishMode = $("fishMode").checked;
    const showScore = $("showScore").checked;
    const netMode = currentNet();
    const threshold = Number($("threshold").value);
    chrome.storage.local.set({
        enabled: enabled,
        fishMode: fishMode,
        netMode: netMode,
        threshold: threshold,
        showScore: showScore,
        reason: reason,
        detail: detail,
        autoSubmit: autoSubmit
    }, () => {
        if (chrome.runtime.lastError) {
            status("保存失败：" + chrome.runtime.lastError.message, false);
            return;
        }
        status("已保存，立即生效");
        setTimeout(() => window.close(), 620);
    });
});

$("detail").addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") $("save").click();
});