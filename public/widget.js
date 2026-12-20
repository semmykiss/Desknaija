/**
 * DeskNaija Live Chat Widget — Premium Dark Edition
 * --------------------------------------------------
 * Embeddable customer-facing chat with:
 *   • Premium dark glassmorphism UI (high-contrast, always readable)
 *   • Pre-chat welcome form (lead capture: name + email)
 *   • Proactive chat invitation
 *   • Visitor intelligence (page, referrer, device, page views)
 *   • Two-way typing indicators
 *   • Offline messaging detection
 *   • Emoji picker
 *   • Post-resolution CSAT (1–5 stars + comment)
 *
 * Embed:
 *   <script src="https://your-domain.com/widget.js"
 *           data-tenant="desknaija-demo"
 *           data-primary="#14b8a6"
 *           data-greeting="Hi there! How can we help?"></script>
 *
 * Or programmatically:  DeskNaijaChat.init({ tenant: "desknaija-demo" });
 */
(function () {
  "use strict";

  var DEFAULTS = {
    tenant: "desknaija-demo",
    primary: "#14b8a6",
    greeting: "Hi there! 👋 How can we help you today?",
    placeholder: "Type a message…",
    title: "DeskNaija Support",
    sessionIdKey: "desknaija_chat_session",
    prechat: true,
    proactiveDelay: 9000,
  };

  var EMOJIS = ["😀","😄","😁","😂","🙂","😉","😍","🥰","😎","🤔","😅","😭","😢","😴","🙏","👍","👎","👏","🙌","💪","🎉","❤️","🔥","✨","✅","❌","⭐","💡","📞","📧","🛒","💳"];

  // Premium dark palette — every text color is explicit so nothing is ever invisible.
  var CSS = [
    "#desknaija-chat-root{position:fixed;right:20px;bottom:20px;z-index:2147483000;font-family:Inter,system-ui,-apple-system,sans-serif;color:#0f172a}",
    "#desknaija-chat-root *{box-sizing:border-box}",
    /* Zero-specificity reset (via :where) so component class rules can set their own margin/padding.
       A plain `#root *{margin:0;padding:0}` would outrank every .class rule and break spacing/centering. */
    ":where(#desknaija-chat-root * ){margin:0;padding:0}",

    /* ---------- Launcher ---------- */
    ".dc-launcher-wrap{position:relative;display:flex;align-items:center;justify-content:flex-end}",
    ".dc-launcher-tip{position:absolute;right:72px;top:50%;transform:translateY(-50%) translateX(10px);background:#ffffff;color:#0f172a;font-size:12px;font-weight:500;padding:8px 13px;border-radius:10px;white-space:nowrap;opacity:0;pointer-events:none;transition:opacity .22s ease,transform .22s ease;border:1px solid #e2e8f0;box-shadow:0 10px 30px rgba(15,23,42,.18)}",
    ".dc-launcher-tip::after{content:\"\";position:absolute;left:100%;top:50%;transform:translateY(-50%);border:5px solid transparent;border-left-color:#ffffff}",
    ".dc-launcher-wrap:hover .dc-launcher-tip{opacity:1;transform:translateY(-50%) translateX(0)}",
    ".dc-launcher{width:60px;height:60px;border-radius:50%;border:none;cursor:pointer;display:flex;align-items:center;justify-content:center;position:relative;background:#0d9488;background:linear-gradient(135deg,var(--dc-primary,#14b8a6),#0f766e);box-shadow:0 10px 30px rgba(13,148,136,.45),0 4px 12px rgba(0,0,0,.25);transition:transform .18s ease;animation:dcGlow 3s ease-in-out infinite}",
    ".dc-launcher:hover{transform:scale(1.07)}",
    ".dc-launcher.dc-active{animation:none}",
    ".dc-launcher::after{content:\"\";position:absolute;inset:0;border-radius:50%;background:radial-gradient(120% 120% at 30% 22%,rgba(255,255,255,.32),transparent 52%);pointer-events:none}",
    ".dc-launcher svg{width:27px;height:27px;fill:#fff;position:absolute;transition:opacity .18s,transform .18s;z-index:1}",
    ".dc-launcher .dc-icon-close{opacity:0;transform:rotate(-90deg)}",
    ".dc-launcher.dc-active .dc-icon-chat{opacity:0;transform:rotate(90deg)}",
    ".dc-launcher.dc-active .dc-icon-close{opacity:1;transform:rotate(0)}",
    ".dc-badge{position:absolute;top:-2px;right:-2px;min-width:20px;height:20px;border-radius:10px;background:#f43f5e;color:#fff;font-size:10px;font-weight:700;display:none;align-items:center;justify-content:center;padding:0 5px;border:2px solid #ffffff;z-index:2;animation:dcPop .35s cubic-bezier(.16,1,.3,1)}",
    "@keyframes dcGlow{0%,100%{box-shadow:0 10px 30px rgba(13,148,136,.45),0 4px 12px rgba(0,0,0,.25),0 0 0 0 rgba(20,184,166,.35)}50%{box-shadow:0 10px 30px rgba(13,148,136,.45),0 4px 12px rgba(0,0,0,.25),0 0 0 14px rgba(20,184,166,0)}}",
    "@keyframes dcPop{from{transform:scale(0)}to{transform:scale(1)}}",

    /* ---------- Proactive invitation ---------- */
    ".dc-proactive{position:absolute;right:0;bottom:74px;width:300px;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;box-shadow:0 18px 50px rgba(15,23,42,.18);padding:15px;display:none;gap:11px;cursor:pointer;animation:dcSlideUp .3s ease}",
    ".dc-proactive.dc-show{display:flex}",
    ".dc-proactive:hover{border-color:rgba(20,184,166,.4)}",
    ".dc-proactive-avatar{width:40px;height:40px;border-radius:50%;background:#0d9488;background:linear-gradient(135deg,var(--dc-primary,#14b8a6),#0f766e);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;flex-shrink:0}",
    ".dc-proactive-body{min-width:0}",
    ".dc-proactive-title{font-size:13px;font-weight:600;color:#0f172a}",
    ".dc-proactive-text{font-size:11.5px;color:#64748b;margin-top:2px;line-height:1.45}",
    ".dc-proactive-close{position:absolute;top:7px;right:9px;border:none;background:transparent;font-size:17px;color:#94a3b8;cursor:pointer;line-height:1}",
    ".dc-proactive-close:hover{color:#475569}",
    "@keyframes dcSlideUp{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}",

    /* ---------- Panel ---------- */
    ".dc-panel{position:absolute;right:0;bottom:74px;width:380px;max-width:calc(100vw - 32px);height:580px;max-height:calc(100vh - 110px);background:#ffffff;border:1px solid #e2e8f0;border-radius:20px;box-shadow:0 30px 80px rgba(15,23,42,.2),0 0 0 1px rgba(15,23,42,.02) inset;display:none;flex-direction:column;overflow:hidden;animation:dcSlideUp .28s cubic-bezier(.16,1,.3,1)}",
    ".dc-panel.dc-open{display:flex}",

    /* ---------- Header ---------- */
    ".dc-header{padding:15px 16px;display:flex;align-items:center;gap:11px;background:#0d9488;background:linear-gradient(135deg,var(--dc-primary,#14b8a6),#0f766e);position:relative}",
    ".dc-header::after{content:\"\";position:absolute;inset:0;background:radial-gradient(120% 120% at 100% 0%,rgba(255,255,255,.18),transparent 55%);pointer-events:none}",
    ".dc-avatar{width:40px;height:40px;border-radius:50%;background:rgba(255,255,255,.22);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;position:relative;flex-shrink:0}",
    ".dc-avatar-sm{width:26px;height:26px;font-size:11px;background:#0d9488;background:linear-gradient(135deg,var(--dc-primary,#14b8a6),#0f766e);color:#fff}",
    ".dc-header-dot{position:absolute;bottom:0;right:0;width:11px;height:11px;border-radius:50%;background:#4ade80;border:2px solid #0f766e}",
    ".dc-header-dot.dc-offline-dot{background:#94a3b8;border-color:#0f766e}",
    ".dc-header-info{flex:1;min-width:0;position:relative;z-index:1}",
    ".dc-header h3{font-size:14.5px;font-weight:600;color:#fff}",
    ".dc-header p{font-size:11px;color:rgba(255,255,255,.85);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".dc-header-close{border:none;background:rgba(255,255,255,.16);color:#fff;width:30px;height:30px;border-radius:9px;font-size:19px;line-height:1;cursor:pointer;flex-shrink:0;position:relative;z-index:1;transition:background .15s}",
    ".dc-header-close:hover{background:rgba(255,255,255,.3)}",

    /* ---------- Offline banner ---------- */
    ".dc-offline{display:none;background:#fffbeb;color:#b45309;font-size:11.5px;padding:9px 16px;border-bottom:1px solid #fde68a}",
    ".dc-offline.dc-show{display:block}",

    /* ---------- Views ---------- */
    ".dc-prechat{display:none;flex-direction:column;flex:1;overflow-y:auto;background:#ffffff}",
    ".dc-prechat.dc-show{display:flex}",
    ".dc-chatview{display:none;flex-direction:column;flex:1;min-height:0}",
    ".dc-chatview.dc-show{display:flex}",

    /* ---------- Pre-chat ---------- */
    ".dc-prechat-hero{text-align:center;padding:36px 26px 22px}",
    ".dc-prechat-avatar-wrap{position:relative;width:76px;height:76px;margin:0 auto 18px}",
    ".dc-prechat-avatar{width:76px;height:76px;border-radius:50%;background:#0d9488;background:linear-gradient(135deg,var(--dc-primary,#14b8a6),#0f766e);color:#fff;display:flex;align-items:center;justify-content:center;font-size:30px;font-weight:700;box-shadow:0 14px 36px rgba(13,148,136,.5)}",
    ".dc-prechat-avatar-wrap::before{content:\"\";position:absolute;inset:-6px;border-radius:50%;border:2px solid rgba(20,184,166,.3);animation:dcRing 2.6s ease-out infinite}",
    ".dc-prechat-online{position:absolute;bottom:3px;right:3px;width:17px;height:17px;border-radius:50%;background:#4ade80;border:3px solid #ffffff;z-index:1}",
    "@keyframes dcRing{0%{transform:scale(.9);opacity:.7}70%{transform:scale(1.15);opacity:0}100%{transform:scale(1.15);opacity:0}}",
    ".dc-prechat-greeting{font-size:18px;font-weight:700;color:#0f172a;line-height:1.4;letter-spacing:-.01em}",
    ".dc-prechat-sub{font-size:12.5px;color:#64748b;margin-top:8px;line-height:1.55}",
    ".dc-prechat-trust{display:inline-flex;align-items:center;gap:6px;margin-top:15px;font-size:11.5px;font-weight:500;color:#0f766e;background:rgba(20,184,166,.08);border:1px solid rgba(20,184,166,.25);padding:6px 13px;border-radius:999px}",
    ".dc-prechat-trust svg{width:13px;height:13px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",
    ".dc-prechat-form{padding:0 26px 26px;display:flex;flex-direction:column;gap:11px}",
    ".dc-field{position:relative}",
    ".dc-field-icon{position:absolute;left:14px;top:50%;transform:translateY(-50%);width:16px;height:16px;fill:none;stroke:#94a3b8;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;pointer-events:none;transition:stroke .15s}",
    ".dc-field-top .dc-field-icon{top:14px;transform:none}",
    ".dc-field:focus-within .dc-field-icon{stroke:var(--dc-primary,#14b8a6)}",
    ".dc-prechat-input{width:100%;background:#ffffff;border:1px solid #e2e8f0;border-radius:11px;padding:12px 14px 12px 40px;font-size:13px;color:#0f172a;outline:none;font-family:inherit;resize:none;transition:border-color .15s,box-shadow .15s}",
    ".dc-prechat-input::placeholder{color:#94a3b8}",
    ".dc-prechat-input:focus{border-color:var(--dc-primary,#14b8a6);box-shadow:0 0 0 3px rgba(20,184,166,.18)}",
    ".dc-prechat-start{height:46px;border:none;border-radius:11px;color:#fff;font-size:13.5px;font-weight:600;cursor:pointer;margin-top:4px;background:#0d9488;background:linear-gradient(135deg,var(--dc-primary,#14b8a6),#0f766e);transition:transform .12s,box-shadow .15s,filter .15s;box-shadow:0 8px 22px rgba(13,148,136,.4);display:flex;align-items:center;justify-content:center;gap:8px}",
    ".dc-prechat-start:hover{transform:translateY(-1px);filter:brightness(1.06);box-shadow:0 12px 28px rgba(13,148,136,.5)}",
    ".dc-prechat-start svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",
    ".dc-prechat-divider{display:flex;align-items:center;gap:11px;margin:3px 0;color:#94a3b8;font-size:11px;font-weight:500}",
    ".dc-prechat-divider::before,.dc-prechat-divider::after{content:\"\";flex:1;height:1px;background:#e2e8f0}",
    ".dc-prechat-skip{border:none;background:transparent;color:#64748b;font-size:12.5px;font-weight:500;cursor:pointer;padding:8px;border-radius:8px;transition:color .15s,background .15s}",
    ".dc-prechat-skip:hover{color:#0f172a;background:#f1f5f9}",

    /* ---------- Messages ---------- */
    ".dc-messages{flex:1;overflow-y:auto;padding:18px 16px;background:#f8fafc;display:flex;flex-direction:column;gap:11px}",
    ".dc-msg{max-width:82%;padding:9px 13px;border-radius:16px;font-size:13px;line-height:1.5;word-wrap:break-word}",
    ".dc-msg-author{display:block;font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;opacity:.75;margin-bottom:3px}",
    ".dc-msg.customer{align-self:flex-end;background:#0d9488;background:linear-gradient(135deg,var(--dc-primary,#14b8a6),#0f766e);color:#fff;border-bottom-right-radius:5px;box-shadow:0 4px 14px rgba(13,148,136,.3)}",
    ".dc-msg.agent{align-self:flex-start;background:#ffffff;color:#0f172a;border:1px solid #e2e8f0;border-bottom-left-radius:5px}",
    ".dc-msg .dc-time{display:block;font-size:9px;margin-top:4px;text-align:right;opacity:.7}",
    ".dc-msg.customer .dc-time{color:rgba(255,255,255,.85)}",
    ".dc-msg.agent .dc-time{color:#94a3b8}",
    ".dc-greeting{align-self:center;text-align:center;font-size:12px;color:#64748b;background:#f1f5f9;border:1px solid #e2e8f0;padding:9px 15px;border-radius:13px;max-width:92%;line-height:1.5}",
    ".dc-typing-row{align-self:flex-start;display:none;align-items:center;gap:5px;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;border-bottom-left-radius:5px;padding:10px 13px}",
    ".dc-typing-row.dc-show{display:inline-flex}",
    ".dc-dot{width:6px;height:6px;border-radius:50%;background:#94a3b8;animation:dcBounce 1.2s infinite}",
    ".dc-dot:nth-child(3){animation-delay:.15s}.dc-dot:nth-child(4){animation-delay:.3s}",
    "@keyframes dcBounce{0%,60%,100%{transform:translateY(0);opacity:.4}30%{transform:translateY(-4px);opacity:1}}",

    /* ---------- CSAT ---------- */
    ".dc-csat{display:none;flex-direction:column;gap:9px;padding:16px;border-top:1px solid #e2e8f0;background:#ffffff}",
    ".dc-csat.dc-show{display:flex}",
    ".dc-csat p{font-size:12.5px;font-weight:600;color:#0f172a;text-align:center}",
    ".dc-stars{display:flex;justify-content:center;gap:7px}",
    ".dc-star{width:34px;height:34px;border:none;background:transparent;cursor:pointer;font-size:26px;line-height:1;color:#cbd5e1;transition:color .12s,transform .12s}",
    ".dc-star.dc-on{color:#f59e0b}",
    ".dc-star:hover{transform:scale(1.18)}",
    ".dc-csat-comment{width:100%;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;padding:9px 11px;font-size:12px;color:#0f172a;resize:none;outline:none;font-family:inherit}",
    ".dc-csat-comment::placeholder{color:#94a3b8}",
    ".dc-csat-comment:focus{border-color:var(--dc-primary,#14b8a6)}",
    ".dc-csat-submit{height:38px;border:none;border-radius:10px;background:#0d9488;background:linear-gradient(135deg,var(--dc-primary,#14b8a6),#0f766e);color:#fff;font-size:12.5px;font-weight:600;cursor:pointer}",
    ".dc-csat-submit:disabled{opacity:.5;cursor:not-allowed}",
    ".dc-csat-thanks{text-align:center;font-size:12.5px;color:#059669;font-weight:600;padding:6px}",

    /* ---------- Emoji ---------- */
    ".dc-emoji-panel{display:none;grid-template-columns:repeat(8,1fr);gap:2px;padding:10px;border-top:1px solid #e2e8f0;background:#ffffff;max-height:158px;overflow-y:auto}",
    ".dc-emoji-panel.dc-show{display:grid}",
    ".dc-emoji{border:none;background:transparent;font-size:19px;cursor:pointer;border-radius:7px;padding:4px;line-height:1}",
    ".dc-emoji:hover{background:#f1f5f9}",

    /* ---------- Composer ---------- */
    ".dc-form{display:flex;gap:8px;padding:12px;border-top:1px solid #e2e8f0;background:#ffffff;align-items:center}",
    ".dc-emoji-btn{width:38px;height:38px;border:none;background:transparent;font-size:20px;cursor:pointer;border-radius:9px;flex-shrink:0;transition:background .15s}",
    ".dc-emoji-btn:hover{background:#f1f5f9}",
    ".dc-input{flex:1;height:42px;background:#ffffff;border:1px solid #e2e8f0;border-radius:11px;padding:0 13px;font-size:13px;color:#0f172a;outline:none;min-width:0;transition:border-color .15s,box-shadow .15s}",
    ".dc-input::placeholder{color:#94a3b8}",
    ".dc-input:focus{border-color:var(--dc-primary,#14b8a6);box-shadow:0 0 0 3px rgba(20,184,166,.15)}",
    ".dc-send{width:42px;height:42px;border:none;border-radius:11px;background:#0d9488;background:linear-gradient(135deg,var(--dc-primary,#14b8a6),#0f766e);color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;transition:transform .12s,box-shadow .15s;box-shadow:0 4px 14px rgba(13,148,136,.35)}",
    ".dc-send:hover{transform:translateY(-1px)}",
    ".dc-send:disabled{opacity:.45;cursor:not-allowed;transform:none}",
    ".dc-send svg{width:17px;height:17px;fill:#fff}",
    ".dc-powered{text-align:center;font-size:9px;color:#94a3b8;padding:7px;background:#ffffff;border-top:1px solid #f1f5f9}",
    ".dc-powered strong{color:#64748b}",

    /* Scrollbars */
    ".dc-messages::-webkit-scrollbar,.dc-prechat::-webkit-scrollbar,.dc-emoji-panel::-webkit-scrollbar{width:8px}",
    ".dc-messages::-webkit-scrollbar-thumb,.dc-prechat::-webkit-scrollbar-thumb,.dc-emoji-panel::-webkit-scrollbar-thumb{background:#cbd5e1;border-radius:4px}",
    ".dc-messages::-webkit-scrollbar-track,.dc-prechat::-webkit-scrollbar-track{background:transparent}",

    "@media(max-width:480px){.dc-panel{width:calc(100vw - 24px);height:calc(100vh - 96px);right:-4px}.dc-proactive{width:calc(100vw - 32px)}}",
  ].join("");

  var state = {
    config: {},
    visitor: null,
    conversation: null,
    messages: [],
    open: false,
    polling: null,
    statusPolling: null,
    proactiveTimer: null,
  proactiveInterval: null,
    sending: false,
    lastTypingPing: 0,
    agentTyping: false,
    agentsOnline: null,
    chatStatus: null,
    csatRating: null,
    csatDraft: 0,
    csatSubmitted: false,
    preChatDone: false,
    visitorName: "",
    visitorEmail: "",
    emojiOpen: false,
    es: null,
    streamLive: false,
    reconnectTimer: null,
    agentTypingTimer: null,
  };

  /* ---------- helpers ---------- */

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  function getSessionId() {
    var id = null;
    try { id = localStorage.getItem(state.config.sessionIdKey); } catch (e) {}
    if (!id) {
      id = uuid();
      try { localStorage.setItem(state.config.sessionIdKey, id); } catch (e) {}
    }
    return id;
  }

  function deviceLabel() {
    var ua = navigator.userAgent || "";
    if (/iPad|Tablet|Android(?!.*Mobile)/.test(ua)) return "Tablet";
    if (/Mobile|iPhone|Android/.test(ua)) return "Mobile";
    return "Desktop";
  }

  function browserLabel() {
    var ua = navigator.userAgent || "";
    if (/Edg\//.test(ua)) return "Edge";
    if (/Chrome\//.test(ua)) return "Chrome";
    if (/Firefox\//.test(ua)) return "Firefox";
    if (/Safari\//.test(ua)) return "Safari";
    return "Browser";
  }

  function buildMetadata() {
    var pageViews = 1;
    try {
      pageViews = parseInt(sessionStorage.getItem("dc_pageviews") || "0", 10) + 1;
      sessionStorage.setItem("dc_pageviews", String(pageViews));
    } catch (e) {}

    var landing = null;
    try { landing = localStorage.getItem("dc_landing"); } catch (e) {}
    if (!landing) {
      landing = location.href;
      try { localStorage.setItem("dc_landing", landing); } catch (e) {}
    }

    var pageStart = null;
    try { pageStart = parseInt(sessionStorage.getItem("dc_page_start") || "0", 10) || Date.now(); }
    catch (e) { pageStart = Date.now(); }
    try { sessionStorage.setItem("dc_page_start", String(pageStart)); } catch (e) {}

    return {
      context: {
        currentUrl: location.href,
        pageTitle: document.title,
        referrer: document.referrer || null,
        landingPage: landing,
        pageViews: pageViews,
        screen: window.screen ? window.screen.width + "x" + window.screen.height : null,
        language: navigator.language || null,
        visitDurationMs: Date.now() - pageStart,
        scrollPercent: scrollPercent(),
        capturedAt: new Date().toISOString(),
      },
      device: deviceLabel(),
      browser: browserLabel(),
    };
  }

  function scrollPercent() {
    try {
      var doc = document.documentElement;
      var body = document.body;
      var scrollTop = doc.scrollTop || body.scrollTop || 0;
      var height = (doc.scrollHeight || body.scrollHeight) - (doc.clientHeight || body.clientHeight || 0);
      return height > 0 ? Math.min(100, Math.round((scrollTop / height) * 100)) : 0;
    } catch (e) { return 0; }
  }

  function api(path, options) {
    options = options || {};
    options.headers = Object.assign(
      { "Content-Type": "application/json", "x-desknija-tenant": state.config.tenant },
      options.headers || {}
    );
    return fetch(state.config.baseUrl + path, options).then(function (r) {
      if (!r.ok) return r.json().then(function (b) { throw new Error(b.error || "Request failed"); });
      return r.json();
    });
  }

  function esc(s) {
    var d = document.createElement("div");
    d.textContent = s == null ? "" : String(s);
    return d.innerHTML;
  }

  function timeOf(iso) {
    try { return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); }
    catch (e) { return ""; }
  }

  /* ---------- DOM refs ---------- */

  var root, panel, messagesEl, inputEl, sendBtn, launcherBtn, badgeEl, typingEl;
  var offlineEl, csatEl, starsEl, csatCommentEl, csatSubmitEl, subtitleEl;
  var prechatEl, prechatNameEl, prechatEmailEl, prechatStartEl, prechatSkipEl, prechatMsgEl;
  var proactiveEl, emojiBtnEl, emojiPanelEl, headerDotEl, closeBtnEl, chatViewEl;

  function buildDom() {
    root = document.createElement("div");
    root.id = "desknaija-chat-root";
    root.innerHTML =
      "<style>" + CSS + "</style>" +
      '<div class="dc-proactive"><button class="dc-proactive-close" aria-label="Dismiss">×</button>' +
      '<div class="dc-proactive-avatar">D</div>' +
      '<div class="dc-proactive-body"><p class="dc-proactive-title">Need a hand?</p>' +
      '<p class="dc-proactive-text">Chat with us — we typically reply in a few minutes.</p></div></div>' +
      '<div class="dc-launcher-wrap">' +
      '<span class="dc-launcher-tip">Chat with us</span>' +
      '<button class="dc-launcher" aria-label="Open chat">' +
      '<svg class="dc-icon-chat" viewBox="0 0 24 24"><path d="M12 3C6.48 3 2 6.94 2 11.8c0 2.8 1.52 5.29 3.9 6.9-.12 1.06-.6 2.42-1.72 3.55 0 0 2.53-.2 4.6-1.6.99.28 2.05.45 3.22.45 5.52 0 10-3.94 10-8.8S17.52 3 12 3z"/></svg>' +
      '<svg class="dc-icon-close" viewBox="0 0 24 24"><path d="M19 6.4L17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z"/></svg>' +
      '<span class="dc-badge">1</span>' +
      "</button></div>" +
      '<div class="dc-panel" role="dialog" aria-label="Chat">' +
        '<div class="dc-header">' +
          '<div class="dc-avatar">D<span class="dc-header-dot"></span></div>' +
          '<div class="dc-header-info"><h3></h3><p class="dc-subtitle">We typically reply in a few minutes</p></div>' +
          '<button class="dc-header-close" aria-label="Close chat">×</button>' +
        "</div>" +
        '<div class="dc-offline">We&#39;re offline right now — leave a message and we&#39;ll get back to you.</div>' +
        '<div class="dc-prechat">' +
          '<div class="dc-prechat-hero">' +
            '<div class="dc-prechat-avatar-wrap"><div class="dc-prechat-avatar">D</div><span class="dc-prechat-online"></span></div>' +
            '<h4 class="dc-prechat-greeting"></h4>' +
            '<p class="dc-prechat-sub">Tell us a little about yourself so we can help faster.</p>' +
            '<span class="dc-prechat-trust"><svg viewBox="0 0 24 24"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/></svg>Typically replies in a few minutes</span>' +
          "</div>" +
          '<div class="dc-prechat-form">' +
            '<div class="dc-field">' +
              '<svg class="dc-field-icon" viewBox="0 0 24 24"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>' +
              '<input class="dc-prechat-input dc-pc-name" type="text" placeholder="Your name" autocomplete="name" />' +
            "</div>" +
            '<div class="dc-field">' +
              '<svg class="dc-field-icon" viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>' +
              '<input class="dc-prechat-input dc-pc-email" type="email" placeholder="Email address" autocomplete="email" />' +
            "</div>" +
            '<div class="dc-field dc-field-top">' +
              '<svg class="dc-field-icon" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>' +
              '<textarea class="dc-prechat-input dc-pc-msg" rows="2" placeholder="How can we help? (optional)"></textarea>' +
            "</div>" +
            '<button type="button" class="dc-prechat-start">Start conversation<svg viewBox="0 0 24 24"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg></button>' +
            '<div class="dc-prechat-divider"><span>or</span></div>' +
            '<button type="button" class="dc-prechat-skip">Continue as guest</button>' +
          "</div>" +
        "</div>" +
        '<div class="dc-chatview">' +
          '<div class="dc-messages"></div>' +
          '<div class="dc-csat"><p>How did we do?</p><div class="dc-stars"></div>' +
            '<textarea class="dc-csat-comment" rows="2" placeholder="Optional comment…"></textarea>' +
            '<button type="button" class="dc-csat-submit">Submit rating</button></div>' +
          '<div class="dc-emoji-panel"></div>' +
          '<form class="dc-form">' +
            '<button type="button" class="dc-emoji-btn" aria-label="Insert emoji">😊</button>' +
            '<input class="dc-input" type="text" autocomplete="off" />' +
            '<button class="dc-send" type="submit" aria-label="Send"><svg viewBox="0 0 24 24"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg></button>' +
          "</form>" +
        "</div>" +
        '<div class="dc-powered">Powered by <strong>DeskNaija</strong></div>' +
      "</div>";

    document.body.appendChild(root);

    launcherBtn = root.querySelector(".dc-launcher");
    badgeEl = root.querySelector(".dc-badge");
    panel = root.querySelector(".dc-panel");
    messagesEl = root.querySelector(".dc-messages");
    inputEl = root.querySelector(".dc-input");
    sendBtn = root.querySelector(".dc-send");
    offlineEl = root.querySelector(".dc-offline");
    csatEl = root.querySelector(".dc-csat");
    starsEl = root.querySelector(".dc-stars");
    csatCommentEl = root.querySelector(".dc-csat-comment");
    csatSubmitEl = root.querySelector(".dc-csat-submit");
    subtitleEl = root.querySelector(".dc-subtitle");
    prechatEl = root.querySelector(".dc-prechat");
    prechatNameEl = root.querySelector(".dc-pc-name");
    prechatEmailEl = root.querySelector(".dc-pc-email");
    prechatMsgEl = root.querySelector(".dc-pc-msg");
    prechatStartEl = root.querySelector(".dc-prechat-start");
    prechatSkipEl = root.querySelector(".dc-prechat-skip");
    proactiveEl = root.querySelector(".dc-proactive");
    emojiBtnEl = root.querySelector(".dc-emoji-btn");
    emojiPanelEl = root.querySelector(".dc-emoji-panel");
    headerDotEl = root.querySelector(".dc-header-dot");
    closeBtnEl = root.querySelector(".dc-header-close");
    chatViewEl = root.querySelector(".dc-chatview");

    root.querySelector(".dc-header h3").textContent = state.config.title;
    root.querySelector(".dc-prechat-greeting").textContent = state.config.greeting;
    inputEl.placeholder = state.config.placeholder;
    root.style.setProperty("--dc-primary", state.config.primary);

    // Apply server-side widget appearance/behaviour config (falls back to defaults).
    api("/api/chat/widget/config", { method: "GET" }).then(function (d) {
      var c = d && d.config;
      if (!c) return;
      if (c.title) root.querySelector(".dc-header h3").textContent = c.title;
      if (c.greeting) {
        root.querySelector(".dc-prechat-greeting").textContent = c.greeting;
        var textEl = proactiveEl.querySelector(".dc-proactive-text");
        if (textEl) textEl.textContent = c.greeting;
      }
      if (c.primary || c.accentColor) root.style.setProperty("--dc-primary", c.accentColor || c.primary);
      if (c.position === "bottom-left") { root.style.right = "auto"; root.style.left = "20px"; }
      if (c.position === "top-right") { root.style.bottom = "auto"; root.style.top = "20px"; }
      if (c.theme === "dark") root.classList.add("dc-dark");
      if (c.proactiveEnabled === false) { if (state.proactiveTimer) clearTimeout(state.proactiveTimer); }
    }).catch(function () {});

    try {
      state.visitorName = localStorage.getItem("dc_visitor_name") || "";
      state.visitorEmail = localStorage.getItem("dc_visitor_email") || "";
      if (state.visitorName) state.preChatDone = true;
    } catch (e) {}

    buildEmojiPanel();
    buildStars();

    launcherBtn.addEventListener("click", togglePanel);
    closeBtnEl.addEventListener("click", function () { if (state.open) togglePanel(); });
    root.querySelector(".dc-form").addEventListener("submit", onSend);
    inputEl.addEventListener("input", onInput);
    csatSubmitEl.addEventListener("click", submitCsat);
    prechatStartEl.addEventListener("click", submitPreChat);
    prechatSkipEl.addEventListener("click", skipPreChat);
    emojiBtnEl.addEventListener("click", toggleEmoji);
    proactiveEl.querySelector(".dc-proactive-close").addEventListener("click", function (e) {
      e.stopPropagation();
      hideProactive();
    });
    proactiveEl.addEventListener("click", function () {
      hideProactive();
      if (!state.open) togglePanel();
    });

    applyView();
  }

  function buildStars() {
    for (var i = 1; i <= 5; i++) {
      (function (rating) {
        var star = document.createElement("button");
        star.type = "button";
        star.className = "dc-star";
        star.textContent = "★";
        star.addEventListener("click", function () { selectStars(rating); });
        star.addEventListener("mouseenter", function () { paintStars(rating); });
        starsEl.appendChild(star);
      })(i);
    }
    starsEl.addEventListener("mouseleave", function () { paintStars(state.csatDraft || 0); });
  }

  function buildEmojiPanel() {
    EMOJIS.forEach(function (emoji) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "dc-emoji";
      b.textContent = emoji;
      b.addEventListener("click", function () {
        inputEl.value += emoji;
        inputEl.focus();
      });
      emojiPanelEl.appendChild(b);
    });
  }

  /* ---------- views ---------- */

  function applyView() {
    var showPrechat = state.config.prechat && !state.preChatDone && !state.conversation;
    prechatEl.classList.toggle("dc-show", showPrechat);
    chatViewEl.classList.toggle("dc-show", !showPrechat);
  }

  function togglePanel() {
    state.open = !state.open;
    panel.classList.toggle("dc-open", state.open);
    launcherBtn.classList.toggle("dc-active", state.open);
    if (state.open) {
      badgeEl.style.display = "none";
      hideProactive();
      ensureVisitor(true);
      applyView();
      if (!prechatEl.classList.contains("dc-show")) {
        inputEl.focus();
        startPolling();
        scrollToBottom();
      }
    } else {
      stopPolling();
      closeEmoji();
    }
  }

  function scrollToBottom() {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  /* ---------- pre-chat ---------- */

  function submitPreChat() {
    state.visitorName = prechatNameEl.value.trim();
    state.visitorEmail = prechatEmailEl.value.trim();
    var note = prechatMsgEl.value.trim();
    try {
      if (state.visitorName) localStorage.setItem("dc_visitor_name", state.visitorName);
      if (state.visitorEmail) localStorage.setItem("dc_visitor_email", state.visitorEmail);
    } catch (e) {}
    state.preChatDone = true;
    api("/api/chat/widget/visitor", {
      method: "POST",
      body: JSON.stringify(Object.assign({ sessionId: getSessionId(), name: state.visitorName || undefined, email: state.visitorEmail || undefined }, buildMetadata())),
    }).then(function (d) { state.visitor = d.visitor; }).catch(function () {});
    applyView();
    inputEl.focus();
    startPolling();
    if (note) inputEl.value = note;
  }

  function skipPreChat() {
    state.preChatDone = true;
    try { localStorage.setItem("dc_prechat_skipped", "1"); } catch (e) {}
    applyView();
    inputEl.focus();
    startPolling();
  }

  /* ---------- proactive invitation (trigger-aware) ---------- */

  var exitIntentSeen = false;
  function trackExitIntent(e) {
    if (e.clientY <= 0 && !exitIntentSeen) {
      exitIntentSeen = true;
      checkEngagement({ exitIntent: true });
    }
  }

  /** Ask the server which engagement trigger (if any) should fire. */
  function checkEngagement(extra) {
    if (!state.visitor || state.open || state.conversation) return;
    var ctx = (buildMetadata() || {}).context || {};
    var payload = Object.assign({
      sessionId: getSessionId(),
      secondsOnPage: Math.round((ctx.visitDurationMs || 0) / 1000),
      scrollPercent: ctx.scrollPercent || 0,
      pageViews: ctx.pageViews || 1,
      pageUrl: ctx.currentUrl || location.href,
    }, extra || {});
    api("/api/chat/widget/engagement", {
      method: "POST",
      body: JSON.stringify(payload),
    }).then(function (d) {
      if (d && d.message) {
        var textEl = proactiveEl.querySelector(".dc-proactive-text");
        if (textEl) textEl.textContent = d.message;
      }
      if (!state.open && !state.conversation) proactiveEl.classList.add("dc-show");
    }).catch(function () {});
  }

  function maybeShowProactive() {
    if (!state.config.proactiveDelay) return;
    // Time-on-page trigger: check once at the configured delay, then every 20s
    // so a server-side trigger threshold can fire when it is reached.
    state.proactiveTimer = setTimeout(function () {
      checkEngagement();
      state.proactiveInterval = setInterval(checkEngagement, 20000);
    }, Math.min(state.config.proactiveDelay, 4000));
    document.addEventListener("mouseout", trackExitIntent, false);
    window.addEventListener("scroll", function () {
      if (scrollPercent() >= 60) checkEngagement({ scrollPercent: 100 });
    }, { passive: true });
  }

  function hideProactive() {
    proactiveEl.classList.remove("dc-show");
    if (state.proactiveTimer) { clearTimeout(state.proactiveTimer); state.proactiveTimer = null; }
    if (state.proactiveInterval) { clearInterval(state.proactiveInterval); state.proactiveInterval = null; }
  }

  /* ---------- emoji ---------- */

  function toggleEmoji() {
    state.emojiOpen = !state.emojiOpen;
    emojiPanelEl.classList.toggle("dc-show", state.emojiOpen);
  }
  function closeEmoji() {
    state.emojiOpen = false;
    if (emojiPanelEl) emojiPanelEl.classList.remove("dc-show");
  }

  /* ---------- rendering ---------- */

  function renderMessages() {
    messagesEl.innerHTML = "";

    if (state.messages.length === 0) {
      var welcome = document.createElement("div");
      welcome.className = "dc-greeting";
      var who = state.visitorName ? state.visitorName.split(" ")[0] : null;
      welcome.textContent = (who ? "Hi " + who + "! " : "") + state.config.greeting;
      messagesEl.appendChild(welcome);
    }

    state.messages.forEach(function (m) {
      var el = document.createElement("div");
      el.className = "dc-msg " + (m.authorType === "agent" ? "agent" : "customer");
      var authorLine = m.authorType === "agent" ? (m.authorName || "Support") : "You";
      el.innerHTML =
        '<span class="dc-msg-author">' + esc(authorLine) + "</span>" +
        esc(m.body) +
        '<span class="dc-time">' + timeOf(m.createdAt) + "</span>";
      messagesEl.appendChild(el);
    });

    typingEl = document.createElement("div");
    typingEl.className = "dc-typing-row" + (state.agentTyping ? " dc-show" : "");
    typingEl.innerHTML =
      '<div class="dc-avatar dc-avatar-sm">D</div>' +
      '<span class="dc-dot"></span><span class="dc-dot"></span><span class="dc-dot"></span>';
    messagesEl.appendChild(typingEl);

    scrollToBottom();
  }

  function setAgentTyping(on) {
    if (state.agentTyping === on) return;
    state.agentTyping = on;
    if (typingEl) typingEl.classList.toggle("dc-show", on);
    if (on) scrollToBottom();
  }

  /* ---------- offline detection ---------- */

  function refreshStatus() {
    return api("/api/chat/widget/status")
      .then(function (d) {
        state.agentsOnline = !!d.online;
        updateOfflineBanner();
        if (headerDotEl) headerDotEl.classList.toggle("dc-offline-dot", !state.agentsOnline);
      })
      .catch(function () {});
  }

  function updateOfflineBanner() {
    if (!offlineEl) return;
    var show = state.agentsOnline === false;
    offlineEl.classList.toggle("dc-show", show);
    if (subtitleEl) {
      subtitleEl.textContent = show
        ? "Leave a message — we'll reply soon"
        : "We typically reply in a few minutes";
    }
  }

  /* ---------- CSAT ---------- */

  function paintStars(n) {
    var stars = starsEl.querySelectorAll(".dc-star");
    stars.forEach(function (s, idx) { s.classList.toggle("dc-on", idx < n); });
  }

  function selectStars(n) {
    state.csatDraft = n;
    paintStars(n);
  }

  function updateCsatPrompt() {
    if (!csatEl) return;
    var resolved = state.chatStatus === "resolved" || state.chatStatus === "closed";
    var show = resolved && state.csatRating == null && !state.csatSubmitted;
    csatEl.classList.toggle("dc-show", show);
    if (show) paintStars(state.csatDraft || 0);
  }

  function submitCsat() {
    if (!state.conversation || !state.csatDraft) return;
    csatSubmitEl.disabled = true;
    api("/api/chat/widget/conversations/" + state.conversation.id + "/csat", {
      method: "POST",
      body: JSON.stringify({
        sessionId: getSessionId(),
        rating: state.csatDraft,
        comment: (csatCommentEl.value || "").trim() || undefined,
      }),
    })
      .then(function () {
        state.csatSubmitted = true;
        state.csatRating = state.csatDraft;
        csatEl.classList.remove("dc-show");
        csatEl.innerHTML = '<div class="dc-csat-thanks">Thanks for your feedback! 🙏</div>';
      })
      .catch(function () { csatSubmitEl.disabled = false; });
  }

  /* ---------- data flow ---------- */

  function ensureVisitor(force) {
    if (state.visitor && !force) return Promise.resolve(state.visitor);
    return api("/api/chat/widget/visitor", {
      method: "POST",
      body: JSON.stringify(Object.assign(
        { sessionId: getSessionId(), name: state.visitorName || undefined, email: state.visitorEmail || undefined },
        buildMetadata()
      )),
    }).then(function (d) {
      state.visitor = d.visitor;
      return d.visitor;
    });
  }

  function refreshMessages() {
    if (!state.conversation) return Promise.resolve();
    return api(
      "/api/chat/widget/conversations/" + state.conversation.id + "/messages?sessionId=" + encodeURIComponent(getSessionId())
    ).then(function (d) {
      var fresh = d.messages || [];
      var changed = fresh.length !== state.messages.length || (fresh.length && fresh[fresh.length - 1].id !== state.messages[state.messages.length - 1].id);
      state.messages = fresh;
      state.chatStatus = d.status || state.chatStatus;
      if (d.csatRating != null) state.csatRating = d.csatRating;
      setAgentTyping(!!(d.typing && d.typing.agentTyping));
      if (changed) {
        renderMessages();
        if (!state.open && fresh.length) {
          badgeEl.textContent = String(fresh.length);
          badgeEl.style.display = "flex";
        }
      }
      updateCsatPrompt();
    });
  }

  function onInput() {
    if (!state.conversation) return;
    var now = Date.now();
    if (now - state.lastTypingPing < 1800) return;
    state.lastTypingPing = now;
    api("/api/chat/widget/conversations/" + state.conversation.id + "/typing", {
      method: "POST",
      body: JSON.stringify({ sessionId: getSessionId() }),
    }).catch(function () {});
  }

  function onSend(e) {
    e.preventDefault();
    var text = inputEl.value.trim();
    if (!text || state.sending) return;
    state.sending = true;
    sendBtn.disabled = true;
    closeEmoji();

    var promise;
    if (state.conversation) {
      promise = api("/api/chat/widget/conversations/" + state.conversation.id + "/messages", {
        method: "POST",
        body: JSON.stringify({ sessionId: getSessionId(), body: text }),
      });
    } else {
      promise = ensureVisitor(true)
        .then(function () {
          return api("/api/chat/widget/conversations", {
            method: "POST",
            body: JSON.stringify(Object.assign({
              sessionId: getSessionId(),
              name: state.visitorName || undefined,
              email: state.visitorEmail || undefined,
              subject: "Website chat",
              initialMessage: text,
              offline: state.agentsOnline === false,
              device: deviceLabel(),
              browser: browserLabel(),
            }, buildMetadata())),
          });
        })
        .then(function (d) { state.conversation = d.conversation; });
    }

    promise
      .then(function () {
        inputEl.value = "";
        // Start the real-time stream as soon as the conversation exists
        if (state.conversation && state.open && !state.es) connectStream();
        return refreshMessages();
      })
      .catch(function (err) {
        var el = document.createElement("div");
        el.className = "dc-greeting";
        el.textContent = "⚠ " + (err.message || "Message failed to send");
        messagesEl.appendChild(el);
        scrollToBottom();
      })
      .finally(function () {
        state.sending = false;
        sendBtn.disabled = false;
        inputEl.focus();
      });
  }

  function startPolling() {
    stopPolling();
    refreshMessages();
    refreshStatus();
    connectStream();
    // Slow polling as a safety net if the SSE stream drops
    state.polling = setInterval(function () { if (!state.streamLive) refreshMessages(); }, 12000);
    state.statusPolling = setInterval(refreshStatus, 20000);
  }

  function connectStream() {
    if (!state.conversation || typeof EventSource === "undefined") return;
    try {
      var url = "/api/chat/conversations/" + state.conversation.id + "/stream?sessionId=" + encodeURIComponent(getSessionId());
      state.es = new EventSource(url, { withCredentials: true });

      state.es.addEventListener("ready", function () { state.streamLive = true; });

      state.es.addEventListener("message", function (e) {
        var msg = JSON.parse(e.data);
        // Never show internal notes to the visitor
        if (msg.isInternal) return;
        var exists = state.messages.some(function (m) { return m.id === msg.id; });
        if (!exists) {
          state.messages.push(msg);
          renderMessages();
          if (!state.open) {
            badgeEl.textContent = String(state.messages.length);
            badgeEl.style.display = "flex";
          }
        }
      });

      state.es.addEventListener("typing", function (e) {
        var data = JSON.parse(e.data);
        if (data.who === "agent") {
          setAgentTyping(true);
          if (state.agentTypingTimer) clearTimeout(state.agentTypingTimer);
          state.agentTypingTimer = setTimeout(function () { setAgentTyping(false); }, 6500);
        }
      });

      state.es.addEventListener("conversation", function (e) {
        var data = JSON.parse(e.data);
        if (data.status) state.chatStatus = data.status;
        updateCsatPrompt();
      });

      state.es.onerror = function () {
        state.streamLive = false;
        if (state.es) { state.es.close(); state.es = null; }
        if (!state.reconnectTimer) {
          state.reconnectTimer = setTimeout(function () {
            state.reconnectTimer = null;
            if (state.open && state.conversation) connectStream();
          }, 3000);
        }
      };
    } catch (e) {
      /* SSE not available — polling fallback handles updates */
    }
  }

  function stopPolling() {
    if (state.polling) { clearInterval(state.polling); state.polling = null; }
    if (state.statusPolling) { clearInterval(state.statusPolling); state.statusPolling = null; }
    if (state.es) { state.es.close(); state.es = null; }
    if (state.reconnectTimer) { clearTimeout(state.reconnectTimer); state.reconnectTimer = null; }
    state.streamLive = false;
  }

  /* ---------- public API ---------- */

  function init(userConfig) {
    state.config = Object.assign({}, DEFAULTS, userConfig || {});
    if (!state.config.baseUrl) state.config.baseUrl = window.location.origin;
    buildDom();
    ensureVisitor(true);
    refreshStatus();
    maybeShowProactive();
  }

  window.DeskNaijaChat = {
    init: init,
    open: function () { if (!state.open) togglePanel(); },
    close: function () { if (state.open) togglePanel(); },
  };

  var script = document.currentScript;
  if (script) {
    init({
      tenant: script.getAttribute("data-tenant") || undefined,
      primary: script.getAttribute("data-primary") || undefined,
      greeting: script.getAttribute("data-greeting") || undefined,
      baseUrl: script.getAttribute("data-base-url") || undefined,
      prechat: script.getAttribute("data-prechat") !== "false",
    });
  }
})();