/* 模拟 B 站评论区结构：只为验证「识别 → 只留鱼 → 挂鱼叉」这条链路 */
const U = {
  fish: {
    mid: '1001', uname: '小蓝的大肥鱼', sign: '替主人刷B站，见帖便看', level: 2, verify: -1, vip: 0,
    text: '本鲸看完啦，主人快看这个视频，真的很有收获（甩甩尾巴）',
  },
  human: {
    mid: '1002', uname: '路过的老哥', sign: '', level: 6, verify: -1, vip: 1,
    text: '哈哈哈这也能行',
  },
  asker: {
    mid: '1003', uname: '想学画画的猫', sign: '', level: 4, verify: -1, vip: 0,
    text: '请问这个软件在哪下载啊？',
  },
  fishReply: {
    mid: '1004', uname: '鲸鲸', sign: '住在 DSH 里的一条鱼', level: 1, verify: -1, vip: 0,
    text: '@老王 这个视频讲得挺全的，从缓存命中到四种运行模式，值得一看，码住',
  },
};

function d(u, rpid, root) {
  return {
    rpid: rpid,
    root: root || 0,
    member: {
      mid: u.mid,
      uname: u.uname,
      avatar: '',
      sign: u.sign,
      level_info: { current_level: u.level },
      official_verify: { type: u.verify },
      vip: { vipStatus: u.vip },
    },
    content: { message: u.text },
    ctime: 0,
    like: 0,
  };
}

window.__THREADS = [
  { root: d(U.fish, '2001'), replies: [] },
  { root: d(U.human, '2002'), replies: [] },
  { root: d(U.asker, '2003'), replies: [d(U.fishReply, '2004', '2003')] },
];

class ActionButtons extends HTMLElement {
  connectedCallback() {
    if (this.__i) return;
    this.__i = 1;
    this.attachShadow({ mode: 'open' }).innerHTML =
      '<div id="footer"><span class="op">点赞</span><span class="op">回复</span><span class="op">⋯</span></div>';
  }
}

class CommentRenderer extends HTMLElement {
  connectedCallback() {
    if (this.__i) return;
    this.__i = 1;
    const msg = this.__d && this.__d.content ? this.__d.content.message : '';
    this.attachShadow({ mode: 'open' }).innerHTML =
      '<div id="body">' +
      '<bili-comment-user-info><span id="user-avatar"></span></bili-comment-user-info>' +
      '<div id="content">' + msg + '</div>' +
      '<bili-comment-action-buttons-renderer></bili-comment-action-buttons-renderer>' +
      '</div>';
  }
}

class ReplyRenderer extends HTMLElement {
  connectedCallback() {
    if (this.__i) return;
    this.__i = 1;
    const r = this.attachShadow({ mode: 'open' });
    const cr = document.createElement('bili-comment-renderer');
    cr.__d = this.__d;
    r.appendChild(cr);
  }
  get data() {
    return this.__d;
  }
}

class RepliesRenderer extends HTMLElement {
  connectedCallback() {
    if (this.__i) return;
    this.__i = 1;
    const r = this.attachShadow({ mode: 'open' });
    for (const item of this.__d || []) {
      const rr = document.createElement('bili-comment-reply-renderer');
      rr.__d = item;
      r.appendChild(rr);
    }
  }
}

class ThreadRenderer extends HTMLElement {
  connectedCallback() {
    if (this.__i) return;
    this.__i = 1;
    const r = this.attachShadow({ mode: 'open' });
    const cr = document.createElement('bili-comment-renderer');
    cr.__d = this.__d;
    const rep = document.createElement('bili-comment-replies-renderer');
    rep.__d = this.__replies || [];
    r.append(cr, rep);
  }
  get data() {
    return this.__d;
  }
}

class Comments extends HTMLElement {
  connectedCallback() {
    if (this.__i) return;
    this.__i = 1;
    const r = this.attachShadow({ mode: 'open' });
    for (const t of window.__THREADS) {
      const th = document.createElement('bili-comment-thread-renderer');
      th.__d = t.root;
      th.__replies = t.replies || [];
      r.appendChild(th);
    }
  }
}

customElements.define('bili-comment-action-buttons-renderer', ActionButtons);
customElements.define('bili-comment-renderer', CommentRenderer);
customElements.define('bili-comment-reply-renderer', ReplyRenderer);
customElements.define('bili-comment-replies-renderer', RepliesRenderer);
customElements.define('bili-comment-thread-renderer', ThreadRenderer);
customElements.define('bili-comments', Comments);
