/**
 * DeskNaija Live Chat Widget
 * --------------------------------------------------
 * Embeddable customer-facing chat with:
 *   Clean, readable chat UI
 *   • Pre-chat welcome form (lead capture: name + email)
 *   • Proactive chat invitation
 *   • Visitor intelligence (page, referrer, device, page views)
 *   • Two-way typing indicators
 *   • Offline messaging detection
 *   • Emoji picker
 *   • Post-resolution CSAT (1-5 stars + comment)
 *
 * Embed:
 *   <script src="https://your-domain.com/widget.js"
 *           data-tenant="desknaija-demo"
 *           data-primary="#4C1D95"
 *           data-greeting="Hi there! How can we help?"></script>
 *
 * Or programmatically:  DeskNaijaChat.init({ tenant: "desknaija-demo" });
 */
(function () {
  "use strict";

  var DEFAULTS = {
    tenant: "desknaija-demo",
    primary: "#4C1D95",
    greeting: "Hi there! How can we help you today?",
    placeholder: "Type a message…",
    title: "DeskNaija Support",
    sessionIdKey: "desknaija_chat_session",
    prechat: true,
    proactiveDelay: 9000,
  };

  var EMOJIS = ["😀","😄","😁","😂","🙂","😉","😍","🥰","😎","🤔","😅","😭","😢","😴","🙏","👍","👎","👏","🙌","💪","🎉","❤️","🔥","✨","✅","❌","⭐","💡","📞","📧","🛒","💳"];

  // Explicit text colors so every element stays readable.
  var CSS = [
    "#desknaija-chat-root{position:fixed;right:20px;bottom:20px;z-index:2147483000;font-family:'Geist',system-ui,-apple-system,'Segoe UI',sans-serif;color:#1C1230}",
    "#desknaija-chat-root *{box-sizing:border-box}",
    /* Zero-specificity reset (via :where) so component class rules can set their own margin/padding.
       A plain `#root *{margin:0;padding:0}` would outrank every .class rule and break spacing/centering. */
    ":where(#desknaija-chat-root * ){margin:0;padding:0}",

    /* ---------- Launcher ---------- */
    ".dc-launcher-wrap{position:relative;display:flex;align-items:center;justify-content:flex-end}",
    ".dc-launcher-tip{position:absolute;right:72px;top:50%;transform:translateY(-50%) translateX(10px);background:#FFFFFF;color:#1C1230;font-size:12px;font-weight:500;padding:8px 13px;border-radius:6px;white-space:nowrap;opacity:0;pointer-events:none;transition:opacity .22s ease,transform .22s ease;border:1px solid #E3DFEC;box-shadow:0 10px 30px rgba(28,18,48,.18)}",
    ".dc-launcher-tip::after{content:\"\";position:absolute;left:100%;top:50%;transform:translateY(-50%);border:5px solid transparent;border-left-color:#FFFFFF}",
    ".dc-launcher-wrap:hover .dc-launcher-tip{opacity:1;transform:translateY(-50%) translateX(0)}",
    ".dc-launcher{width:60px;height:60px;border-radius:50%;border:none;cursor:pointer;display:flex;align-items:center;justify-content:center;position:relative;background:var(--dc-primary,#4C1D95);box-shadow:0 4px 14px rgba(28,18,48,.18);transition:transform .18s ease}",
    ".dc-launcher:hover{transform:scale(1.07)}",
    
    ".dc-launcher svg{width:27px;height:27px;fill:#FFFFFF;position:absolute;transition:opacity .18s,transform .18s;z-index:1}",
    ".dc-launcher .dc-icon-close{opacity:0;transform:rotate(-90deg)}",
    ".dc-launcher.dc-active .dc-icon-chat{opacity:0;transform:rotate(90deg)}",
    ".dc-launcher.dc-active .dc-icon-close{opacity:1;transform:rotate(0)}",
    ".dc-badge{position:absolute;top:-2px;right:-2px;min-width:20px;height:20px;border-radius:6px;background:#A32A2A;color:#FFFFFF;font-size:10px;font-weight:700;display:none;align-items:center;justify-content:center;padding:0 5px;border:2px solid #FFFFFF;z-index:2;animation:dcPop .35s cubic-bezier(.16,1,.3,1)}",
    "@keyframes dcPop{from{transform:scale(0)}to{transform:scale(1)}}",

    /* ---------- Proactive invitation ---------- */
    ".dc-proactive{position:absolute;right:0;bottom:74px;width:300px;background:#FFFFFF;border:1px solid #E3DFEC;border-radius:8px;box-shadow:0 18px 50px rgba(28,18,48,.18);padding:15px;display:none;gap:11px;cursor:pointer;animation:dcSlideUp .3s ease}",
    ".dc-proactive.dc-show{display:flex}",
    ".dc-proactive:hover{border-color:rgba(76,29,149,.4)}",
    ".dc-proactive-avatar{width:40px;height:40px;border-radius:50%;background:var(--dc-primary,#4C1D95);color:#FFFFFF;display:flex;align-items:center;justify-content:center;font-weight:700;flex-shrink:0}",
    ".dc-proactive-body{min-width:0}",
    ".dc-proactive-title{font-size:13px;font-weight:600;color:#1C1230}",
    ".dc-proactive-text{font-size:11.5px;color:#635B76;margin-top:2px;line-height:1.45}",
    ".dc-proactive-close{position:absolute;top:7px;right:9px;border:none;background:transparent;font-size:17px;color:#857D9B;cursor:pointer;line-height:1}",
    ".dc-proactive-close:hover{color:#635B76}",
    "@keyframes dcSlideUp{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}",

    /* ---------- Panel ---------- */
    ".dc-panel{position:absolute;right:0;bottom:74px;width:380px;max-width:calc(100vw - 32px);height:600px;max-height:calc(100vh - 96px);background:#FFFFFF;border:1px solid #E3DFEC;border-radius:8px;box-shadow:0 16px 44px rgba(28,18,48,.16);display:none;flex-direction:column;overflow:hidden;animation:dcSlideUp .28s cubic-bezier(.16,1,.3,1)}",
    ".dc-panel.dc-open{display:flex}",

    /* ---------- Header ---------- */
    ".dc-header{padding:16px;display:flex;align-items:center;gap:12px;background:var(--dc-primary,#4C1D95);position:relative;border-bottom:1px solid rgba(255,255,255,.12)}",
    ".dc-avatar{width:42px;height:42px;border-radius:50%;background:rgba(255,255,255,.18);color:#FFFFFF;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:16px;position:relative;flex-shrink:0}",
    ".dc-avatar-sm{width:26px;height:26px;font-size:11px;background:var(--dc-primary,#4C1D95);color:#FFFFFF}",
    ".dc-header-dot{position:absolute;bottom:0;right:0;width:11px;height:11px;border-radius:50%;background:#1D6B43;border:2px solid var(--dc-primary,#4C1D95)}",
    ".dc-header-dot.dc-offline-dot{background:#857D9B;border-color:var(--dc-primary,#4C1D95)}",
    ".dc-header-info{flex:1;min-width:0;position:relative;z-index:1;display:flex;flex-direction:column;justify-content:center;gap:4px}",
    ".dc-header h3{font-size:15px;font-weight:600;line-height:1.3;letter-spacing:-.005em;color:#FFFFFF;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".dc-header p{font-size:11.5px;line-height:1.45;color:rgba(255,255,255,.84);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".dc-header-close{border:none;background:rgba(255,255,255,.14);color:#FFFFFF;width:32px;height:32px;border-radius:6px;font-size:19px;line-height:1;cursor:pointer;flex-shrink:0;position:relative;z-index:1;transition:background .15s}",
    ".dc-header-close:hover{background:rgba(255,255,255,.26)}",

    /* ---------- Offline banner ---------- */
    ".dc-offline{display:none;background:#FDF3E1;color:#8A5A0A;font-size:11.5px;padding:9px 16px;border-bottom:1px solid #E8D3A8}",
    ".dc-offline.dc-show{display:block}",

    /* ---------- Views ---------- */
    ".dc-prechat{display:none;flex-direction:column;flex:1;overflow-y:auto;background:#FFFFFF}",
    ".dc-prechat.dc-show{display:flex}",
    ".dc-chatview{display:none;flex-direction:column;flex:1;min-height:0}",
    ".dc-chatview.dc-show{display:flex}",

    /* ---------- Pre-chat ---------- */
    ".dc-prechat-hero{text-align:center;padding:20px 24px 14px}",
    ".dc-prechat-avatar-wrap{position:relative;width:60px;height:60px;margin:0 auto 12px}",
    ".dc-prechat-avatar{width:60px;height:60px;border-radius:50%;background:var(--dc-primary,#4C1D95);color:#FFFFFF;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:700}",
    ".dc-prechat-online{position:absolute;bottom:2px;right:2px;width:15px;height:15px;border-radius:50%;background:#1D6B43;border:3px solid #FFFFFF;z-index:1}",
    ".dc-prechat-greeting{font-size:17px;font-weight:700;color:#1C1230;line-height:1.35;letter-spacing:-.01em}",
    ".dc-prechat-sub{font-size:12px;color:#635B76;margin-top:5px;line-height:1.5}",
    ".dc-prechat-trust{display:inline-flex;align-items:center;gap:6px;margin-top:10px;font-size:11px;font-weight:500;color:#635B76;background:#F6F5F9;border:1px solid #E3DFEC;padding:5px 11px;border-radius:6px}",
    ".dc-prechat-trust svg{width:12px;height:12px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",
    ".dc-prechat-form{padding:0 24px 18px;display:flex;flex-direction:column;gap:8px}",
    ".dc-field{position:relative}",
    ".dc-field-icon{position:absolute;left:14px;top:50%;transform:translateY(-50%);width:16px;height:16px;fill:none;stroke:#857D9B;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;pointer-events:none;transition:stroke .15s}",
    ".dc-field-top .dc-field-icon{top:14px;transform:none}",
    ".dc-field:focus-within .dc-field-icon{stroke:var(--dc-primary,#4C1D95)}",
    ".dc-prechat-input{width:100%;background:#FFFFFF;border:1px solid #E3DFEC;border-radius:6px;padding:10px 12px 10px 38px;font-size:13px;color:#1C1230;outline:none;font-family:inherit;resize:none;line-height:1.45;transition:border-color .15s,box-shadow .15s}",
    ".dc-prechat-input::placeholder{color:#857D9B}",
    ".dc-prechat-input:focus{border-color:var(--dc-primary,#4C1D95);box-shadow:0 0 0 3px rgba(76,29,149,.18)}",
    ".dc-prechat-start{height:44px;border:none;border-radius:6px;color:#FFFFFF;font-size:13.5px;font-weight:600;cursor:pointer;margin-top:2px;background:var(--dc-primary,#4C1D95);transition:filter .15s;display:flex;align-items:center;justify-content:center;gap:8px;flex-shrink:0}",
    ".dc-prechat-start:hover{filter:brightness(0.95)}",
    ".dc-prechat-start svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",
    ".dc-prechat-divider{display:flex;align-items:center;gap:11px;margin:2px 0;color:#857D9B;font-size:11px;font-weight:500}",
    ".dc-prechat-divider::before,.dc-prechat-divider::after{content:\"\";flex:1;height:1px;background:#E3DFEC}",
    ".dc-prechat-skip{border:none;background:transparent;color:#635B76;font-size:12.5px;font-weight:500;cursor:pointer;padding:6px;border-radius:6px;transition:color .15s,background .15s}",
    ".dc-prechat-skip:hover{color:#1C1230;background:#F0EEF5}",

    /* ---------- Messages ---------- */
    ".dc-messages{flex:1;overflow-y:auto;padding:18px 16px;background:#F6F5F9;display:flex;flex-direction:column;gap:11px}",
    ".dc-msg{max-width:82%;padding:9px 13px;border-radius:8px;font-size:13px;line-height:1.5;word-wrap:break-word}",
    ".dc-msg-author{display:block;font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;opacity:.75;margin-bottom:3px}",
    ".dc-quote{display:block;border-left:2px solid currentColor;padding-left:7px;margin:2px 0 6px;font-size:11.5px;line-height:1.4;opacity:.8;word-wrap:break-word}",
    ".dc-quote-author{display:block;font-size:10px;font-weight:700;margin-bottom:1px}",
    ".dc-msg.customer{align-self:flex-end;background:var(--dc-primary,#4C1D95);color:#FFFFFF;border-bottom-right-radius:5px}",
    ".dc-msg.customer .dc-msg-author{display:none}",
    ".dc-msg.customer .dc-time{color:rgba(255,255,255,.78);margin-top:2px}",
    ".dc-msg.agent{align-self:flex-start;background:#FFFFFF;color:#1C1230;border:1px solid #E3DFEC;border-bottom-left-radius:5px}",
    ".dc-msg .dc-time{display:block;font-size:9.5px;margin-top:4px;text-align:right;opacity:.72}",
    ".dc-greeting{align-self:center;text-align:center;font-size:12px;color:#635B76;background:#F0EEF5;border:1px solid #E3DFEC;padding:9px 15px;border-radius:8px;max-width:92%;line-height:1.5}",
    ".dc-greeting.dc-error{align-self:center;color:#A32A2A;background:#FBEAEA;border-color:#F0C4C4}",
    ".dc-typing-row{align-self:flex-start;display:none;align-items:center;gap:5px;background:#FFFFFF;border:1px solid #E3DFEC;border-radius:8px;border-bottom-left-radius:5px;padding:10px 13px}",
    ".dc-typing-row.dc-show{display:inline-flex}",
    ".dc-dot{width:6px;height:6px;border-radius:50%;background:#857D9B;animation:dcBounce 1.2s infinite}",
    ".dc-dot:nth-child(3){animation-delay:.15s}.dc-dot:nth-child(4){animation-delay:.3s}",
    "@keyframes dcBounce{0%,60%,100%{transform:translateY(0);opacity:.4}30%{transform:translateY(-4px);opacity:1}}",

    /* ---------- CSAT ---------- */
    ".dc-csat{display:none;flex-direction:column;gap:9px;padding:16px;border-top:1px solid #E3DFEC;background:#FFFFFF}",
    ".dc-csat.dc-show{display:flex}",
    ".dc-csat p{font-size:12.5px;font-weight:600;color:#1C1230;text-align:center}",
    ".dc-stars{display:flex;justify-content:center;gap:7px}",
    ".dc-star{width:34px;height:34px;border:none;background:transparent;cursor:pointer;font-size:26px;line-height:1;color:#D8D2E3;transition:color .12s,transform .12s}",
    ".dc-star.dc-on{color:#C9A75C}",
    ".dc-star:hover{transform:scale(1.18)}",
    ".dc-csat-comment{width:100%;background:#FFFFFF;border:1px solid #E3DFEC;border-radius:6px;padding:9px 11px;font-size:12px;color:#1C1230;resize:none;outline:none;font-family:inherit}",
    ".dc-csat-comment::placeholder{color:#857D9B}",
    ".dc-csat-comment:focus{border-color:var(--dc-primary,#4C1D95)}",
    ".dc-csat-submit{height:38px;border:none;border-radius:6px;background:var(--dc-primary,#4C1D95);color:#FFFFFF;font-size:12.5px;font-weight:600;cursor:pointer}",
    ".dc-csat-submit:disabled{opacity:.5;cursor:not-allowed}",
    ".dc-csat-thanks{text-align:center;font-size:12.5px;color:#1D6B43;font-weight:600;padding:6px}",

    /* ---------- Voice call ---------- */
    ".dc-call-btn{display:none;border:none;background:rgba(255,255,255,.14);color:#FFFFFF;width:32px;height:32px;border-radius:6px;cursor:pointer;flex-shrink:0;position:relative;z-index:1;align-items:center;justify-content:center;transition:background .15s}",
    ".dc-call-btn.dc-show{display:flex}",
    ".dc-call-btn:hover{background:rgba(255,255,255,.26)}",
    ".dc-call-btn:disabled{opacity:.45;cursor:not-allowed}",
    ".dc-call-btn svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",
    ".dc-call{display:none;flex-direction:column;gap:10px;padding:12px 14px;border-bottom:1px solid #E3DFEC;background:#EEE8FA}",
    ".dc-call.dc-show{display:flex}",
    ".dc-call-top{display:flex;align-items:center;gap:10px}",
    ".dc-call-pulse{width:10px;height:10px;border-radius:50%;background:#4C1D95;flex-shrink:0;animation:dcCallPulse 1.2s infinite}",
    "@keyframes dcCallPulse{0%,100%{opacity:.35;transform:scale(.85)}50%{opacity:1;transform:scale(1.15)}}",
    ".dc-call-info{min-width:0;flex:1}",
    ".dc-call-title{font-size:12.5px;font-weight:600;color:#1C1230}",
    ".dc-call-sub{font-size:11px;color:#635B76;margin-top:1px}",
    ".dc-call-actions{display:flex;gap:7px}",
    ".dc-call-actions button{height:34px;border-radius:6px;border:none;font-size:12px;font-weight:600;cursor:pointer;padding:0 12px;font-family:inherit}",
    ".dc-call-accept{flex:1;background:#4C1D95;color:#FFFFFF}",
    ".dc-call-accept:hover{filter:brightness(1.06)}",
    ".dc-call-mute{flex:1;background:#FFFFFF;border:1px solid #D8D2E3 !important;color:#1C1230}",
    ".dc-call-mute.dc-muted{background:#FDF3E1;border-color:#E8D3A8 !important;color:#8A5A0A}",
    ".dc-call-end{flex:1;background:#A32A2A;color:#FFFFFF}",
    ".dc-call-end:hover{filter:brightness(1.06)}",

    /* ---------- Emoji ---------- */
    ".dc-emoji-panel{display:none;grid-template-columns:repeat(8,1fr);gap:2px;padding:10px;border-top:1px solid #E3DFEC;background:#FFFFFF;max-height:158px;overflow-y:auto}",
    ".dc-emoji-panel.dc-show{display:grid}",
    ".dc-emoji{border:none;background:transparent;font-size:19px;cursor:pointer;border-radius:6px;padding:4px;line-height:1}",
    ".dc-emoji:hover{background:#F0EEF5}",

    /* ---------- Composer ---------- */
    ".dc-form{display:flex;gap:8px;padding:12px;border-top:1px solid #E3DFEC;background:#FFFFFF;align-items:center}",
    ".dc-emoji-btn{width:38px;height:38px;border:none;background:transparent;font-size:20px;cursor:pointer;border-radius:6px;flex-shrink:0;transition:background .15s}",
    ".dc-emoji-btn:hover{background:#F0EEF5}",
    ".dc-input{flex:1;height:42px;background:#FFFFFF;border:1px solid #E3DFEC;border-radius:6px;padding:0 13px;font-size:13px;color:#1C1230;outline:none;min-width:0;transition:border-color .15s,box-shadow .15s}",
    ".dc-input::placeholder{color:#857D9B}",
    ".dc-input:focus{border-color:var(--dc-primary,#4C1D95);box-shadow:0 0 0 3px rgba(76,29,149,.15)}",
    ".dc-send{width:42px;height:42px;border:none;border-radius:6px;background:var(--dc-primary,#4C1D95);color:#FFFFFF;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;transition:transform .12s,box-shadow .15s;box-shadow:0 4px 14px rgba(76,29,149,.28)}",
    ".dc-send:hover{transform:translateY(-1px)}",
    ".dc-send:disabled{opacity:.45;cursor:not-allowed;transform:none}",
    ".dc-send svg{width:17px;height:17px;fill:#FFFFFF}",
    ".dc-powered{font-size:9px;color:#857D9B;background:#FFFFFF}",
    ".dc-powered strong{color:#635B76}",
    ".dc-footer{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 12px;background:#FFFFFF;border-top:1px solid #F0EEF5}",
    ".dc-end-chat{border:none;background:transparent;color:#635B76;font-size:10px;font-weight:700;letter-spacing:.02em;padding:4px 8px;border-radius:6px;cursor:pointer;transition:background .15s,color .15s}",
    ".dc-end-chat:hover{background:#FBEAEA;color:#A32A2A}",
    ".dc-end-chat:disabled{opacity:.5;cursor:not-allowed}",
    ".dc-msg.dc-msg-system{align-self:center;background:#F0EEF5;color:#635B76;font-size:11px;padding:5px 10px;border-radius:6px}",
    ".dc-input:disabled{background:#F6F5F9;color:#857D9B;cursor:not-allowed}",
    ".dc-send:disabled{opacity:.45;cursor:not-allowed;transform:none}",

    /* Scrollbars */
    ".dc-messages::-webkit-scrollbar,.dc-prechat::-webkit-scrollbar,.dc-emoji-panel::-webkit-scrollbar{width:8px}",
    ".dc-messages::-webkit-scrollbar-thumb,.dc-prechat::-webkit-scrollbar-thumb,.dc-emoji-panel::-webkit-scrollbar-thumb{background:#D8D2E3;border-radius:4px}",
    ".dc-messages::-webkit-scrollbar-track,.dc-prechat::-webkit-scrollbar-track{background:transparent}",

    /* ---------- Guided flows + answer bot ---------- */
    ".dc-assist{display:none;flex-direction:column;gap:8px;padding:10px 14px;border-top:1px solid #E3DFEC;background:#F6F5F9;max-height:46%;overflow-y:auto;flex-shrink:0}",
    ".dc-assist.dc-show{display:flex}",
    ".dc-assist-title{font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:#635B76}",
    ".dc-flow-card{display:flex;flex-direction:column;gap:2px;text-align:left;width:100%;background:#FFFFFF;border:1px solid #E3DFEC;border-radius:6px;padding:9px 11px;cursor:pointer;font-family:inherit;transition:border-color .15s,box-shadow .15s}",
    ".dc-flow-card:hover{border-color:var(--dc-primary,#4C1D95);box-shadow:0 2px 8px rgba(28,18,48,.06)}",
    ".dc-flow-card strong{font-size:12.5px;font-weight:600;color:#1C1230}",
    ".dc-flow-card span{font-size:11px;color:#635B76;line-height:1.4}",
    ".dc-flow-log{display:flex;flex-direction:column;gap:6px}",
    ".dc-flow-bubble{font-size:12px;line-height:1.5;padding:8px 10px;border-radius:6px;max-width:92%}",
    ".dc-flow-bubble.bot{align-self:flex-start;background:#FFFFFF;border:1px solid #E3DFEC;color:#1C1230}",
    ".dc-flow-bubble.user{align-self:flex-end;background:var(--dc-primary,#4C1D95);color:#FFFFFF}",
    ".dc-flow-bubble-title{display:block;font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;opacity:.7;margin-bottom:2px}",
    ".dc-flow-options{display:flex;flex-wrap:wrap;gap:6px}",
    ".dc-assist-btn{border:1px solid #D8D2E3;background:#FFFFFF;color:#1C1230;border-radius:6px;padding:6px 12px;font-size:11.5px;font-weight:500;cursor:pointer;font-family:inherit;transition:border-color .15s,color .15s}",
    ".dc-assist-btn:hover{border-color:var(--dc-primary,#4C1D95);color:var(--dc-primary,#4C1D95)}",
    ".dc-assist-btn.dc-assist-primary{border-color:transparent;background:var(--dc-primary,#4C1D95);color:#FFFFFF}",
    ".dc-assist-btn.dc-assist-link{border:none;background:transparent;padding:2px 0;color:#635B76;text-decoration:underline;font-size:11px}",
    ".dc-bot-row{display:flex;gap:6px}",
    ".dc-bot-input{flex:1;min-width:0;height:34px;border:1px solid #E3DFEC;border-radius:6px;padding:0 10px;font-size:12px;font-family:inherit;color:#1C1230;background:#FFFFFF;outline:none}",
    ".dc-bot-input:focus{border-color:var(--dc-primary,#4C1D95)}",
    ".dc-bot-ask{height:34px;border:none;border-radius:6px;padding:0 12px;background:var(--dc-primary,#4C1D95);color:#FFFFFF;font-size:12px;font-weight:600;cursor:pointer;font-family:inherit}",
    ".dc-bot-ask:disabled{opacity:.55;cursor:not-allowed}",
    ".dc-bot-result{background:#FFFFFF;border:1px solid #E3DFEC;border-radius:6px;padding:9px 11px;font-size:12px;line-height:1.5;color:#1C1230;display:flex;flex-direction:column;gap:6px}",
    ".dc-bot-result a{color:var(--dc-primary,#4C1D95);font-size:11px;text-decoration:underline}",
    ".dc-bot-sources{display:flex;flex-direction:column;gap:2px}",
    ".dc-assist-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}",
    ".dc-rtl .dc-msg.customer{align-self:flex-start;border-bottom-right-radius:8px;border-bottom-left-radius:5px}",
    ".dc-rtl .dc-msg.agent{align-self:flex-end;border-bottom-left-radius:8px;border-bottom-right-radius:5px}",
    ".dc-rtl .dc-msg .dc-time{text-align:left}",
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
    flows: [],
    flow: null,
    botResult: null,
    botPending: false,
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
    ending: false,
    es: null,
    streamLive: false,
    visitorEs: null,
    visitorEsLive: false,
    reconnectTimer: null,
    agentTypingTimer: null,
    callPhase: "idle",
    callId: null,
    callPc: null,
    callLocalStream: null,
    callPendingIce: [],
    callRemoteSet: false,
    callMuted: false,
    callSeconds: 0,
    callStarting: false,
    callTimer: null,
    callRingTimer: null,
    callAudio: null,
    callSeq: 0,
    callSignalChain: Promise.resolve(),
    callSyncTimer: null,
    callConnectTimer: null,
    callDisconnectTimer: null,
    callIceBatchTimer: null,
    callOutIce: [],
    callSdpSent: false,
    callOfferer: false,
    callRestartAttempted: false,
    callLastOfferSdp: null,
    callLastAnswerSdp: null,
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
      if (!r.ok) {
        return r.text().then(function (t) {
          var b = null;
          try { b = JSON.parse(t); } catch (e) { b = null; }
          throw new Error((b && b.error) || ("Request failed (" + r.status + ")"));
        });
      }
      return r.text().then(function (t) {
        if (!t) return {};
        try { return JSON.parse(t); } catch (e) { return {}; }
      });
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
  var assistEl;
  var prechatEl, prechatNameEl, prechatEmailEl, prechatStartEl, prechatSkipEl, prechatMsgEl;
  var proactiveEl, emojiBtnEl, emojiPanelEl, headerDotEl, closeBtnEl, chatViewEl;
  var callBtnEl, callEl, callTitleEl, callSubEl, callAcceptEl, callMuteEl, callEndEl;
  var endBtnEl;

  function buildDom() {
    root = document.createElement("div");
    root.id = "desknaija-chat-root";
    root.innerHTML =
      "<style>" + CSS + "</style>" +
      '<div class="dc-proactive"><button class="dc-proactive-close" aria-label="Dismiss">×</button>' +
      '<div class="dc-proactive-avatar">D</div>' +
      '<div class="dc-proactive-body"><p class="dc-proactive-title">Need a hand?</p>' +
      '<p class="dc-proactive-text">Chat with us - we typically reply in a few minutes.</p></div></div>' +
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
          '<button class="dc-call-btn" type="button" aria-label="Start voice call" title="Free internet voice call">' +
            '<svg viewBox="0 0 24 24"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>' +
          "</button>" +
          '<button class="dc-header-close" aria-label="Close chat">×</button>' +
        "</div>" +
        '<div class="dc-offline">We&#39;re offline right now - leave a message and we&#39;ll get back to you.</div>' +
        '<div class="dc-prechat">' +
          '<div class="dc-prechat-hero">' +
            '<div class="dc-prechat-avatar-wrap"><div class="dc-prechat-avatar">D</div><span class="dc-prechat-online"></span></div>' +
            '<h4 class="dc-prechat-greeting"></h4>' +
            '<p class="dc-prechat-sub">Tell us a little about yourself so we can help faster.</p>' +
            '<span class="dc-prechat-trust"><svg viewBox="0 0 24 24"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/></svg><span class="dc-prechat-trust-text">Typically replies in a few minutes</span></span>' +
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
            '<button type="button" class="dc-prechat-start"><span class="dc-prechat-start-label">Start conversation</span><svg viewBox="0 0 24 24"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg></button>' +
            '<div class="dc-prechat-divider"><span>or</span></div>' +
            '<button type="button" class="dc-prechat-skip">Continue as guest</button>' +
          "</div>" +
        "</div>" +
        '<div class="dc-chatview">' +
          '<div class="dc-call">' +
            '<div class="dc-call-top"><span class="dc-call-pulse"></span>' +
              '<div class="dc-call-info"><p class="dc-call-title">Voice call</p><p class="dc-call-sub"></p></div>' +
            "</div>" +
            '<div class="dc-call-actions">' +
              '<button type="button" class="dc-call-accept">Accept</button>' +
              '<button type="button" class="dc-call-mute">Mute</button>' +
              '<button type="button" class="dc-call-end">End call</button>' +
            "</div>" +
          "</div>" +
          '<div class="dc-messages"></div>' +
          '<div class="dc-assist"></div>' +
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
        '<div class="dc-footer">' +
          '<span class="dc-powered">Powered by <strong>DeskNaija</strong></span>' +
          '<button type="button" class="dc-end-chat" style="display:none">End chat</button>' +
        '</div>' +
      "</div>";

    document.body.appendChild(root);

    launcherBtn = root.querySelector(".dc-launcher");
    badgeEl = root.querySelector(".dc-badge");
    panel = root.querySelector(".dc-panel");
    messagesEl = root.querySelector(".dc-messages");
    inputEl = root.querySelector(".dc-input");
    sendBtn = root.querySelector(".dc-send");
    offlineEl = root.querySelector(".dc-offline");
    assistEl = root.querySelector(".dc-assist");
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
    callBtnEl = root.querySelector(".dc-call-btn");
    callEl = root.querySelector(".dc-call");
    callTitleEl = root.querySelector(".dc-call-title");
    callSubEl = root.querySelector(".dc-call-sub");
    callAcceptEl = root.querySelector(".dc-call-accept");
    callMuteEl = root.querySelector(".dc-call-mute");
    callEndEl = root.querySelector(".dc-call-end");
    endBtnEl = root.querySelector(".dc-end-chat");

    root.querySelector(".dc-header h3").textContent = state.config.title;
    root.querySelector(".dc-prechat-greeting").textContent = state.config.greeting;
    inputEl.placeholder = state.config.placeholder;
    root.style.setProperty("--dc-primary", state.config.primary);

    // Apply server-side widget appearance/behaviour config (falls back to defaults).
    // Includes resolved localisation strings, RTL direction and guided flows.
    var langParam = detectLocale();
    api("/api/chat/widget/config?lang=" + encodeURIComponent(langParam), { method: "GET" }).then(function (d) {
      applyServerConfig(d && d.config);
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
    callBtnEl.addEventListener("click", startCall);
    callAcceptEl.addEventListener("click", acceptCall);
    callMuteEl.addEventListener("click", toggleCallMute);
    callEndEl.addEventListener("click", hangupCall);
    endBtnEl.addEventListener("click", onEndChatClick);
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

  /* ---------- localisation ---------- */

  /** Resolve the visitor language: ?lang= override, saved choice, then the browser language. */
  function detectLocale() {
    var explicit = null;
    try {
      var params = new URLSearchParams(window.location.search);
      explicit = params.get("lang") || params.get("locale");
    } catch (e) {}
    if (!explicit) {
      try { explicit = localStorage.getItem("dc_lang"); } catch (e) {}
    }
    if (!explicit) {
      try {
        explicit = navigator.language || (navigator.languages && navigator.languages[0]) || "";
      } catch (e) {}
    }
    return explicit || "";
  }

  function S(key, fallback) {
    return (state.config.strings && state.config.strings[key]) || fallback || "";
  }

  function applyStrings() {
    var s = state.config.strings;
    if (!s || !Object.keys(s).length) return;
    var q = function (sel) { return root.querySelector(sel); };
    var set = function (sel, text) { var el = q(sel); if (el && text) el.textContent = text; };
    set(".dc-header h3", state.config.title);
    set(".dc-subtitle", s.subtitle);
    set(".dc-offline", state.config.offlineMessage);
    set(".dc-prechat-greeting", state.config.greeting);
    set(".dc-prechat-sub", s.prechatSub);
    set(".dc-prechat-trust-text", s.subtitle);
    set(".dc-prechat-start-label", s.startConversation);
    set(".dc-prechat-skip", s.continueAsGuest);
    set(".dc-proactive-title", s.proactiveTitle);
    set(".dc-proactive-text", s.proactiveText || state.config.greeting);
    set(".dc-csat p", s.csatQuestion);
    var nameEl = q(".dc-pc-name"); if (nameEl && s.namePlaceholder) nameEl.placeholder = s.namePlaceholder;
    var emailEl = q(".dc-pc-email"); if (emailEl && s.emailPlaceholder) emailEl.placeholder = s.emailPlaceholder;
    var msgEl = q(".dc-pc-msg"); if (msgEl && s.messagePlaceholder) msgEl.placeholder = s.messagePlaceholder;
    if (csatCommentEl && s.csatComment) csatCommentEl.placeholder = s.csatComment;
    if (csatSubmitEl && s.csatSubmit) csatSubmitEl.textContent = s.csatSubmit;
    var tip = q(".dc-launcher-tip"); if (tip) tip.textContent = state.config.title;
    updateComposerState();
    updateAssist();
  }

  function applyServerConfig(c) {
    if (!c) return;
    if (c.strings) state.config.strings = c.strings;
    if (c.locale) {
      state.config.locale = c.locale;
      try { localStorage.setItem("dc_lang", c.locale); } catch (e) {}
    }
    if (c.dir === "rtl") root.classList.add("dc-rtl");
    if (c.title) state.config.title = c.title;
    if (c.greeting) state.config.greeting = c.greeting;
    if (c.offlineMessage) state.config.offlineMessage = c.offlineMessage;
    if (c.primary || c.accentColor) root.style.setProperty("--dc-primary", c.accentColor || c.primary);
    if (c.position === "bottom-left") { root.style.right = "auto"; root.style.left = "20px"; }
    if (c.position === "top-right") { root.style.bottom = "auto"; root.style.top = "20px"; }
    if (c.theme === "dark") root.classList.add("dc-dark");
    if (c.proactiveEnabled === false) { if (state.proactiveTimer) clearTimeout(state.proactiveTimer); }
    if (Array.isArray(c.flows)) {
      state.flows = c.flows.filter(function (f) { return f && f.nodes && f.nodes.length; });
    }
    applyStrings();
  }

  /* ---------- guided flows + answer bot (before a conversation exists) ---------- */

  function findFlowNode(flow, id) {
    var nodes = (flow && flow.nodes) || [];
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i] && nodes[i].id === id) return nodes[i];
    }
    return null;
  }

  function startFlow(flow) {
    var entry = flow.nodes && flow.nodes[0];
    if (!entry) return;
    state.flow = {
      flow: flow,
      nodeId: entry.id,
      log: flow.welcomeMessage ? [{ who: "bot", text: flow.welcomeMessage }] : [],
      ended: false,
    };
    state.botResult = null;
    renderAssist();
    scrollToBottom();
  }

  function appendFlowBubble(parent, entry) {
    if (!entry || !entry.text) return;
    var el = document.createElement("div");
    el.className = "dc-flow-bubble " + (entry.who === "user" ? "user" : "bot");
    if (entry.title) {
      var t = document.createElement("span");
      t.className = "dc-flow-bubble-title";
      t.textContent = entry.title;
      el.appendChild(t);
    }
    var body = document.createElement("span");
    body.textContent = entry.text;
    el.appendChild(body);
    parent.appendChild(el);
  }

  function chooseFlowOption(o) {
    var st = state.flow;
    if (!st || !o) return;
    st.log.push({ who: "user", text: o.label });
    if (o.action === "handoff") {
      handoffFromFlow(st.flow, o.label);
      return;
    }
    if (o.reply) st.log.push({ who: "bot", text: o.reply });
    if (o.next) {
      var node = findFlowNode(st.flow, o.next);
      if (node) { st.nodeId = node.id; renderAssist(); return; }
    }
    st.ended = true;
    renderAssist();
  }

  function renderFlowAssist() {
    var st = state.flow;
    var node = findFlowNode(st.flow, st.nodeId);
    var log = document.createElement("div");
    log.className = "dc-flow-log";
    st.log.forEach(function (entry) { appendFlowBubble(log, entry); });
    if (node && !st.ended) appendFlowBubble(log, { who: "bot", title: node.title || st.flow.name, text: node.message });
    assistEl.appendChild(log);

    var actions = document.createElement("div");
    actions.className = "dc-flow-options";
    if (!st.ended && node && node.options && node.options.length) {
      node.options.forEach(function (o) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "dc-assist-btn" + (o.action === "handoff" ? " dc-assist-primary" : "");
        btn.textContent = o.label;
        btn.addEventListener("click", function () { chooseFlowOption(o); });
        actions.appendChild(btn);
      });
    } else {
      var handoffBtn = document.createElement("button");
      handoffBtn.type = "button";
      handoffBtn.className = "dc-assist-btn dc-assist-primary";
      handoffBtn.textContent = S("handoff", "Talk to an agent");
      handoffBtn.addEventListener("click", function () { handoffFromFlow(st.flow, null); });
      actions.appendChild(handoffBtn);
      var back = document.createElement("button");
      back.type = "button";
      back.className = "dc-assist-btn dc-assist-link";
      back.textContent = "Back to topics";
      back.addEventListener("click", function () { state.flow = null; state.botResult = null; renderAssist(); });
      actions.appendChild(back);
    }
    assistEl.appendChild(actions);
  }

  function handoffFromFlow(flow, extra) {
    var picks = [];
    if (state.flow && state.flow.log) {
      state.flow.log.forEach(function (e) { if (e.who === "user") picks.push(e.text); });
    }
    state.flow = null;
    state.botResult = null;
    var text = "I'd like to talk to an agent" +
      (flow && flow.name ? " about " + flow.name : "") +
      (extra ? " (" + extra + ")" : "") +
      (picks.length ? ". Topics: " + picks.join(", ") : "") + ".";
    updateAssist();
    startConversationWithMessage(text);
  }

  function startConversationWithMessage(text) {
    if (state.conversation || state.sending) return;
    state.sending = true;
    ensureVisitor(false)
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
      .then(function (d) {
        state.conversation = d.conversation;
        state.sending = false;
        updateCallButton();
        updateComposerState();
        updateAssist();
        if (state.open && !state.es) connectStream();
        refreshMessages().catch(function () {});
      })
      .catch(function (err) {
        state.sending = false;
        var el = document.createElement("div");
        el.className = "dc-greeting";
        el.textContent = (err && err.message) || "Could not connect you to an agent";
        messagesEl.appendChild(el);
        scrollToBottom();
      });
  }

  function askBot(question) {
    var q = (question || "").trim();
    if (!q || state.botPending) return;
    state.botQuestion = q;
    state.botPending = true;
    renderAssist();
    api("/api/chat/widget/bot", {
      method: "POST",
      body: JSON.stringify({ message: q }),
    })
      .then(function (d) {
        state.botPending = false;
        state.botResult = d && typeof d === "object" ? d : null;
        renderAssist();
      })
      .catch(function () {
        state.botPending = false;
        state.botResult = { matched: false, answer: null, sources: [], suggestHandoff: true, error: true };
        renderAssist();
      });
  }

  function renderBotAssist() {
    var title = document.createElement("p");
    title.className = "dc-assist-title";
    title.textContent = S("answerBotTitle", "Quick answers");
    assistEl.appendChild(title);

    var form = document.createElement("form");
    form.className = "dc-bot-row";
    var input = document.createElement("input");
    input.type = "text";
    input.className = "dc-bot-input";
    input.placeholder = S("askPlaceholder", "Ask a question...");
    input.disabled = state.botPending;
    var btn = document.createElement("button");
    btn.type = "submit";
    btn.className = "dc-bot-ask";
    btn.disabled = state.botPending;
    btn.textContent = state.botPending ? "..." : "Ask";
    form.appendChild(input);
    form.appendChild(btn);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      askBot(input.value);
    });
    assistEl.appendChild(form);

    if (state.botResult) {
      var card = document.createElement("div");
      card.className = "dc-bot-result";
      var text = document.createElement("span");
      text.textContent = state.botResult.matched
        ? (state.botResult.answer || "")
        : (state.botResult.error
            ? "Quick answers are unavailable right now."
            : "I couldn't find a matching article. An agent can help.");
      card.appendChild(text);
      if (state.botResult.matched && state.botResult.sources && state.botResult.sources.length) {
        var sources = document.createElement("div");
        sources.className = "dc-bot-sources";
        state.botResult.sources.forEach(function (src) {
          var link = document.createElement("a");
          link.href = state.config.baseUrl + "/portal/kb/" + encodeURIComponent(src.slug) + "?tenant=" + encodeURIComponent(state.config.tenant);
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = src.title;
          sources.appendChild(link);
        });
        card.appendChild(sources);
      }
      var actions = document.createElement("div");
      actions.className = "dc-assist-actions";
      if (!state.botResult.matched || state.botResult.suggestHandoff) {
        var handoffBtn = document.createElement("button");
        handoffBtn.type = "button";
        handoffBtn.className = "dc-assist-btn dc-assist-primary";
        handoffBtn.textContent = S("handoff", "Talk to an agent");
        handoffBtn.addEventListener("click", function () {
          var asked = state.botQuestion || "";
          state.botResult = null;
          updateAssist();
          startConversationWithMessage("I need help with: " + asked);
        });
        actions.appendChild(handoffBtn);
      }
      card.appendChild(actions);
      assistEl.appendChild(card);
    }
  }

  function renderAssist() {
    if (!assistEl) return;
    assistEl.innerHTML = "";
    var flows = state.flows || [];
    if (!state.flow && flows.length) {
      var title = document.createElement("p");
      title.className = "dc-assist-title";
      title.textContent = S("flowChoose", "Choose a topic to get started:");
      assistEl.appendChild(title);
      flows.forEach(function (f) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "dc-flow-card";
        var strong = document.createElement("strong");
        strong.textContent = f.name || "Flow";
        btn.appendChild(strong);
        if (f.description) {
          var span = document.createElement("span");
          span.textContent = f.description;
          btn.appendChild(span);
        }
        btn.addEventListener("click", function () { startFlow(f); });
        assistEl.appendChild(btn);
      });
    }
    if (state.flow) renderFlowAssist();
    renderBotAssist();
  }

  function updateAssist() {
    if (!assistEl) return;
    var prechatShowing = prechatEl.classList.contains("dc-show");
    var show = !state.conversation && !prechatShowing;
    assistEl.classList.toggle("dc-show", show && !!chatViewEl.classList.contains("dc-show"));
    if (show) renderAssist();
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
    updateCallButton();
    updateComposerState();
    updateAssist();
  }

  function updateComposerState() {
    if (!inputEl) return;
    var closed = state.chatStatus === "resolved" || state.chatStatus === "closed";
    inputEl.disabled = closed || !!state.ending;
    sendBtn.disabled = closed || state.sending || !!state.ending;
    inputEl.placeholder = closed
      ? (S("endedMessage", "This chat has ended.") || "This chat has ended.")
      : (S("typeMessage", state.config.placeholder) || state.config.placeholder || "Type a message...");
    if (endBtnEl) {
      endBtnEl.style.display = state.conversation ? "" : "none";
      endBtnEl.disabled = !!state.ending;
      endBtnEl.textContent = closed
        ? (S("newChat", "New chat") || "New chat")
        : state.ending ? "Ending..." : (S("endChat", "End chat") || "End chat");
    }
  }

  function resetToNewConversation() {
    if (state.es) { state.es.close(); state.es = null; }
    if (state.reconnectTimer) { clearTimeout(state.reconnectTimer); state.reconnectTimer = null; }
    state.streamLive = false;
    state.conversation = null;
    state.messages = [];
    state.chatStatus = null;
    state.csatRating = null;
    state.csatDraft = 0;
    state.csatSubmitted = false;
    state.agentTyping = false;
    state.callSeq = 0;
    state.flow = null;
    state.botResult = null;
    state.botQuestion = "";
    if (csatEl) csatEl.classList.remove("dc-show");
    updateCallButton();
    updateCsatPrompt();
    renderMessages();
    updateComposerState();
    applyView();
    inputEl.focus();
  }

  function onEndChatClick() {
    if (!state.conversation) return;
    var closed = state.chatStatus === "resolved" || state.chatStatus === "closed";
    if (closed) {
      resetToNewConversation();
      return;
    }
    if (state.ending) return;
    if (state.callPhase !== "idle") hangupCall();
    state.ending = true;
    updateComposerState();
    api("/api/chat/widget/conversations/" + state.conversation.id + "/end", {
      method: "POST",
      body: JSON.stringify({ sessionId: getSessionId() }),
    })
      .then(function () {
        state.ending = false;
        state.chatStatus = "closed";
        state.messages.push({
          id: "ended-" + Date.now(),
          authorType: "system",
          authorName: "",
          body: "You ended this chat.",
          createdAt: new Date().toISOString(),
        });
        renderMessages();
        updateCsatPrompt();
        updateCallButton();
        updateComposerState();
      })
      .catch(function () {
        state.ending = false;
        updateComposerState();
      });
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
      if (state.callPhase !== "idle") hangupCall();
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
    }).then(function (d) { state.visitor = d.visitor; connectVisitorStream(); }).catch(function () {});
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

  /** Ask the server whether a proactive prompt has fired for this visitor. */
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
      // Prompts also arrive over the visitor SSE stream; render here as a
      // fallback in case the stream is still connecting.
      if (d && d.message) showProactiveMessage(d.message);
    }).catch(function () {});
  }

  /** Show a server-pushed proactive prompt (idempotent while chat is closed). */
  function showProactiveMessage(message) {
    if (!message || state.open || state.conversation) return;
    var textEl = proactiveEl.querySelector(".dc-proactive-text");
    if (textEl) textEl.textContent = message;
    proactiveEl.classList.add("dc-show");
  }

  function maybeShowProactive() {
    if (!state.config.proactiveDelay) return;
    // Time-on-page triggers need periodic visitor signals; the prompt itself is
    // delivered instantly over SSE (or in the signal response as a fallback).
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
      updateAssist();
    }

    state.messages.forEach(function (m) {
      var el = document.createElement("div");
      var isSystem = m.authorType === "system";
      el.className = "dc-msg " + (isSystem ? "dc-msg-system" : m.authorType === "agent" ? "agent" : "customer");
      if (isSystem) {
        el.textContent = m.body;
      } else {
        var authorLine = m.authorType === "agent" ? (m.authorName || "Support") : "You";
        var quote = "";
        if (m.replyTo && !m.replyTo.isInternal) {
          quote =
            '<span class="dc-quote"><span class="dc-quote-author">' +
            esc(m.replyTo.authorName || "Support") +
            "</span>" +
            esc(m.replyTo.body) +
            "</span>";
        }
        el.innerHTML =
          '<span class="dc-msg-author">' + esc(authorLine) + "</span>" +
          quote +
          esc(m.body) +
          '<span class="dc-time">' + timeOf(m.createdAt) + "</span>";
      }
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

  function applyStatus(d) {
    if (!d || typeof d.online !== "boolean") return;
    state.agentsOnline = !!d.online;
    updateOfflineBanner();
    if (headerDotEl) headerDotEl.classList.toggle("dc-offline-dot", !state.agentsOnline);
  }

  function refreshStatus() {
    return api("/api/chat/widget/status?sessionId=" + encodeURIComponent(getSessionId()))
      .then(function (d) { applyStatus(d); })
      .catch(function () {});
  }

  function updateOfflineBanner() {
    if (!offlineEl) return;
    var show = state.agentsOnline === false;
    offlineEl.classList.toggle("dc-show", show);
    if (subtitleEl) {
      subtitleEl.textContent = show
        ? (S("subtitle", "Leave a message - we'll reply soon"))
        : (S("subtitle", "We typically reply in a few minutes"));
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
        csatEl.innerHTML = '<div class="dc-csat-thanks">Thanks for your feedback.</div>';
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
      connectVisitorStream();
      return d.visitor;
    });
  }

  function refreshMessages() {
    if (!state.conversation) return Promise.resolve();
    return api(
      "/api/chat/widget/conversations/" + state.conversation.id + "/messages?sessionId=" + encodeURIComponent(getSessionId())
    ).then(function (d) {
      var fresh = (d.messages || []).slice();
      // Keep optimistic bubbles that the server snapshot has not caught up with yet.
      state.messages.forEach(function (m) {
        if (!m.pending) return;
        var landed = fresh.some(function (f) { return f.authorType === "customer" && f.body === m.body; });
        if (!landed) fresh.push(m);
      });
      var changed = fresh.length !== state.messages.length || (fresh.length && fresh[fresh.length - 1].id !== state.messages[state.messages.length - 1].id);
      state.messages = fresh;
      state.chatStatus = d.status || state.chatStatus;
      if (d.csatRating != null) state.csatRating = d.csatRating;
      updateCallButton();
      updateComposerState();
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
    if (state.chatStatus === "resolved" || state.chatStatus === "closed") return;
    state.sending = true;
    sendBtn.disabled = true;
    closeEmoji();

    // Render the message immediately; waiting for the POST round trip and the
    // follow-up refresh made typing feel stalled, especially on first message.
    var localId = "local-" + Date.now() + "-" + Math.random().toString(36).slice(2);
    var optimistic = {
      id: localId,
      authorType: "customer",
      authorName: "You",
      body: text,
      createdAt: new Date().toISOString(),
      pending: true,
    };
    state.messages.push(optimistic);
    renderMessages();
    inputEl.value = "";
    inputEl.focus();

    function dropLocal() {
      state.messages = state.messages.filter(function (m) { return m.id !== localId; });
    }

    var promise;
    if (state.conversation) {
      promise = api("/api/chat/widget/conversations/" + state.conversation.id + "/messages", {
        method: "POST",
        body: JSON.stringify({ sessionId: getSessionId(), body: text }),
      }).then(function (d) {
        dropLocal();
        if (d && d.message && !state.messages.some(function (m) { return m.id === d.message.id; })) {
          state.messages.push(d.message);
        } else {
          // Some deployments return an empty body for the send; reconcile
          // from the server so the optimistic bubble does not vanish.
          refreshMessages().catch(function () {});
        }
        renderMessages();
      });
    } else {
      promise = ensureVisitor(false)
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
        .then(function (d) {
          state.conversation = d.conversation;
          updateCallButton();
          updateComposerState();
          updateAssist();
          // Start the real-time stream as soon as the conversation exists
          if (state.open && !state.es) connectStream();
          // The create response omits messages; reconcile in the background so
          // the optimistic bubble stays visible without delaying the send.
          refreshMessages().catch(function () {});
        });
    }

    promise
      .catch(function (err) {
        dropLocal();
        if (state.conversation) {
          renderMessages();
          if (!inputEl.value) inputEl.value = text;
        } else {
          renderMessages();
          var raw = (err && err.message) ? String(err.message) : "";
          var technical = !raw || /json|unexpected|fetch|network|request failed|load failed/i.test(raw);
          var friendly = technical
            ? "We couldn't send that message. Please check your connection and try again."
            : raw;
          var existing = messagesEl.querySelector(".dc-error");
          if (existing) existing.remove();
          var el = document.createElement("div");
          el.className = "dc-greeting dc-error";
          el.setAttribute("role", "alert");
          el.textContent = friendly;
          messagesEl.appendChild(el);
          scrollToBottom();
        }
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
    connectVisitorStream();
    // Slow polling as a safety net if the SSE stream drops
    state.polling = setInterval(function () { if (!state.streamLive) refreshMessages(); }, 12000);
    state.statusPolling = setInterval(refreshStatus, 60000);
  }

  /**
   * Visitor-level SSE stream (exists before any conversation): receives
   * proactive engagement prompts and live agent availability without polling.
   * EventSource reconnects automatically and the server replays missed events
   * from Last-Event-ID.
   */
  function connectVisitorStream() {
    if (typeof EventSource === "undefined" || state.visitorEs) return;
    try {
      var url =
        state.config.baseUrl +
        "/api/chat/widget/stream?sessionId=" +
        encodeURIComponent(getSessionId()) +
        "&tenant=" +
        encodeURIComponent(state.config.tenant);
      var es = new EventSource(url, { withCredentials: true });
      state.visitorEs = es;

      es.addEventListener("ready", function (e) {
        state.visitorEsLive = true;
        try { applyStatus(JSON.parse(e.data)); } catch (err) {}
      });
      es.addEventListener("status", function (e) {
        try { applyStatus(JSON.parse(e.data)); } catch (err) {}
      });
      es.addEventListener("engagement", function (e) {
        try {
          var data = JSON.parse(e.data);
          if (data && data.message) showProactiveMessage(data.message);
        } catch (err) {}
      });
      es.onerror = function () {
        state.visitorEsLive = false;
      };
    } catch (e) {
      state.visitorEs = null;
    }
  }

  function connectStream() {
    if (!state.conversation || typeof EventSource === "undefined") return;
    try {
      var url =
        "/api/chat/conversations/" +
        state.conversation.id +
        "/stream?sessionId=" +
        encodeURIComponent(getSessionId()) +
        "&tenant=" +
        encodeURIComponent(state.config.tenant);
      state.es = new EventSource(url, { withCredentials: true });

      state.es.addEventListener("ready", function () {
        state.streamLive = true;
        if (state.callId && state.callPhase !== "idle") syncCallSignals();
      });

      state.es.addEventListener("message", function (e) {
        var msg = JSON.parse(e.data);
        // Never show internal notes to the visitor
        if (msg.isInternal) return;
        var exists = state.messages.some(function (m) { return m.id === msg.id; });
        if (!exists) {
          // Replace the matching optimistic bubble instead of duplicating it.
          var pendingIndex = -1;
          if (msg.authorType === "customer") {
            for (var i = state.messages.length - 1; i >= 0; i--) {
              if (state.messages[i].pending && state.messages[i].body === msg.body) {
                pendingIndex = i;
                break;
              }
            }
          }
          if (pendingIndex >= 0) state.messages[pendingIndex] = msg;
          else state.messages.push(msg);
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
        updateCallButton();
        updateComposerState();
      });

      state.es.addEventListener("call", function (e) {
        try {
          var sig = JSON.parse(e.data);
          if (sig && sig.seq && sig.seq > state.callSeq) state.callSeq = sig.seq;
          handleCallSignal(sig);
        } catch (err) {
          /* ignore malformed signaling payloads */
        }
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
      /* SSE not available - polling fallback handles updates */
    }
  }

  function stopPolling() {
    if (state.polling) { clearInterval(state.polling); state.polling = null; }
    if (state.statusPolling) { clearInterval(state.statusPolling); state.statusPolling = null; }
    if (state.es) { state.es.close(); state.es = null; }
    if (state.reconnectTimer) { clearTimeout(state.reconnectTimer); state.reconnectTimer = null; }
    state.streamLive = false;
  }

  /* ---------- free internet voice calling (WebRTC) ---------- */

  var CALL_ICE_SERVERS = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];

  function formatCallTime(total) {
    var m = Math.floor(total / 60);
    var s = total % 60;
    return (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s;
  }

  function sendCallSignal(sig) {
    if (!state.conversation) return Promise.resolve();
    var body = Object.assign({ sessionId: getSessionId() }, sig);
    return api("/api/chat/widget/conversations/" + state.conversation.id + "/call", {
      method: "POST",
      body: JSON.stringify(body),
    }).catch(function () {});
  }

  function updateCallButton() {
    if (!callBtnEl) return;
    var closed = state.chatStatus === "resolved" || state.chatStatus === "closed";
    callBtnEl.classList.toggle("dc-show", !closed);
    callBtnEl.disabled = state.callPhase !== "idle" || !!state.callStarting;
  }

  function updateCallUi() {
    updateCallButton();
    if (!callEl) return;
    var phase = state.callPhase;
    callEl.classList.toggle("dc-show", phase !== "idle");
    callAcceptEl.style.display = phase === "incoming" ? "" : "none";
    callMuteEl.style.display = phase === "active" ? "" : "none";
    callMuteEl.classList.toggle("dc-muted", state.callMuted);
    callMuteEl.textContent = state.callMuted ? "Unmute" : "Mute";
    if (phase === "incoming") {
      callTitleEl.textContent = "Incoming voice call";
      callSubEl.textContent = "Support is calling you";
      callEndEl.textContent = "Decline";
    } else if (phase === "outgoing") {
      callTitleEl.textContent = "Calling support…";
      callSubEl.textContent = "Ringing…";
      callEndEl.textContent = "Cancel";
    } else if (phase === "connecting") {
      callTitleEl.textContent = "Connecting…";
      callSubEl.textContent = "Setting up your secure audio call";
      callEndEl.textContent = "End call";
    } else if (phase === "active") {
      callTitleEl.textContent = "Voice call in progress";
      callSubEl.textContent = formatCallTime(state.callSeconds);
      callEndEl.textContent = "End call";
    }
  }

  function callSetPhase(phase) {
    state.callPhase = phase;
    updateCallUi();
  }

  function callShowNotice(msg) {
    var el = document.createElement("div");
    el.className = "dc-greeting";
    el.textContent = msg;
    messagesEl.appendChild(el);
    scrollToBottom();
  }

  var CALL_GATHER_TIMEOUT_MS = 1500;
  var CALL_CONNECT_TIMEOUT_MS = 20000;
  var CALL_ICE_BATCH_MS = 150;
  var CALL_DISCONNECT_GRACE_MS = 6000;

  function callClearTimers() {
    if (state.callTimer) { clearInterval(state.callTimer); state.callTimer = null; }
    if (state.callRingTimer) { clearTimeout(state.callRingTimer); state.callRingTimer = null; }
    if (state.callConnectTimer) { clearTimeout(state.callConnectTimer); state.callConnectTimer = null; }
    if (state.callDisconnectTimer) { clearTimeout(state.callDisconnectTimer); state.callDisconnectTimer = null; }
    if (state.callIceBatchTimer) { clearTimeout(state.callIceBatchTimer); state.callIceBatchTimer = null; }
    if (state.callSyncTimer) { clearInterval(state.callSyncTimer); state.callSyncTimer = null; }
  }

  function callTeardown() {
    callClearTimers();
    if (state.callPc) {
      try {
        state.callPc.onicecandidate = null;
        state.callPc.ontrack = null;
        state.callPc.onconnectionstatechange = null;
        state.callPc.oniceconnectionstatechange = null;
        state.callPc.close();
      } catch (e) {}
      state.callPc = null;
    }
    if (state.callLocalStream) {
      state.callLocalStream.getTracks().forEach(function (t) { t.stop(); });
      state.callLocalStream = null;
    }
    if (state.callAudio) {
      try { state.callAudio.pause(); state.callAudio.srcObject = null; } catch (e) {}
      state.callAudio = null;
    }
    state.callPendingIce = [];
    state.callOutIce = [];
    state.callRemoteSet = false;
    state.callSdpSent = false;
    state.callOfferer = false;
    state.callRestartAttempted = false;
    state.callLastOfferSdp = null;
    state.callLastAnswerSdp = null;
    state.callId = null;
    state.callSeconds = 0;
    state.callMuted = false;
  }

  function callFinish(message) {
    callTeardown();
    callSetPhase("idle");
    if (message) callShowNotice(message);
  }

  function callWaitIce(pc, timeoutMs) {
    if (pc.iceGatheringState === "complete") return Promise.resolve();
    return new Promise(function (resolve) {
      var settled = false;
      function done() {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { pc.removeEventListener("icegatheringstatechange", onChange); } catch (e) {}
        resolve();
      }
      function onChange() { if (pc.iceGatheringState === "complete") done(); }
      try { pc.addEventListener("icegatheringstatechange", onChange); } catch (e) { pc.onicegatheringstatechange = onChange; }
      var timer = setTimeout(done, timeoutMs);
    });
  }

  function callFlushOutIce(callId) {
    var batch = state.callOutIce.splice(0);
    if (batch.length > 0 && state.callId === callId) {
      sendCallSignal({ action: "ice", callId: callId, candidates: batch });
    }
  }

  function callScheduleIceFlush(callId) {
    if (state.callIceBatchTimer) return;
    state.callIceBatchTimer = setTimeout(function () {
      state.callIceBatchTimer = null;
      callFlushOutIce(callId);
    }, CALL_ICE_BATCH_MS);
  }

  function callStartConnectTimer(callId) {
    if (state.callConnectTimer) { clearTimeout(state.callConnectTimer); state.callConnectTimer = null; }
    state.callConnectTimer = setTimeout(function () {
      state.callConnectTimer = null;
      if (state.callPhase === "connecting" && state.callId === callId) {
        sendCallSignal({ action: "end", callId: callId, reason: "connection_timeout" });
        callFinish("Could not connect the call. Please try again.");
      }
    }, CALL_CONNECT_TIMEOUT_MS);
  }

  function callStartSyncTimer() {
    if (state.callSyncTimer) return;
    state.callSyncTimer = setInterval(function () {
      if (state.callPhase !== "connecting") {
        clearInterval(state.callSyncTimer);
        state.callSyncTimer = null;
        return;
      }
      syncCallSignals();
    }, 2000);
  }

  function syncCallSignals() {
    if (!state.conversation || !state.callId) return;
    var convId = state.conversation.id;
    var callId = state.callId;
    var after = state.callSeq;
    api("/api/chat/widget/conversations/" + convId + "/call?sessionId=" +
      encodeURIComponent(getSessionId()) + "&callId=" + encodeURIComponent(callId) + "&after=" + after)
      .then(function (data) {
        if (!data || !data.signals || state.callId !== callId) return;
        data.signals.forEach(function (sig) {
          if (sig.seq && sig.seq > state.callSeq) state.callSeq = sig.seq;
          handleCallSignal(sig);
        });
      })
      .catch(function () {});
  }

  function callSendOffer(pc, callId, iceRestart) {
    state.callOfferer = true;
    state.callSdpSent = false;
    state.callOutIce = [];
    var opts = { offerToReceiveAudio: true };
    if (iceRestart) opts.iceRestart = true;
    return pc.createOffer(opts).then(function (offer) {
      return pc.setLocalDescription(offer);
    }).then(function () {
      return callWaitIce(pc, CALL_GATHER_TIMEOUT_MS);
    }).then(function () {
      var sdp = JSON.stringify(pc.localDescription);
      state.callOutIce = [];
      state.callSdpSent = true;
      var sig = { action: "offer", callId: callId, sdp: sdp };
      if (iceRestart) sig.iceRestart = true;
      sendCallSignal(sig);
    });
  }

  function callTryIceRestart(pc, callId) {
    if (!state.callOfferer || state.callRestartAttempted) return false;
    if (pc.signalingState !== "stable") return false;
    state.callRestartAttempted = true;
    callSetPhase("connecting");
    callStartConnectTimer(callId);
    callStartSyncTimer();
    callSendOffer(pc, callId, true).catch(function () {
      if (state.callId === callId) callFinish("Call disconnected.");
    });
    return true;
  }

  function createCallPeer(callId) {
    var PC = window.RTCPeerConnection || window.webkitRTCPeerConnection;
    if (!PC) throw new Error("Voice calling is not supported in this browser.");
    var pc = new PC({ iceServers: CALL_ICE_SERVERS });
    pc.onicecandidate = function (e) {
      if (!e.candidate) return;
      state.callOutIce.push(e.candidate.toJSON());
      if (state.callSdpSent) callScheduleIceFlush(callId);
    };
    pc.ontrack = function (e) {
      if (!state.callAudio) {
        state.callAudio = new Audio();
        state.callAudio.autoplay = true;
      }
      state.callAudio.srcObject = e.streams && e.streams[0] ? e.streams[0] : new MediaStream([e.track]);
      var p = state.callAudio.play();
      if (p && p.catch) p.catch(function () {});
    };
    pc.onconnectionstatechange = function () {
      if (state.callPc !== pc) return;
      var cs = pc.connectionState;
      if (cs === "connected") {
        if (state.callConnectTimer) { clearTimeout(state.callConnectTimer); state.callConnectTimer = null; }
        if (state.callDisconnectTimer) { clearTimeout(state.callDisconnectTimer); state.callDisconnectTimer = null; }
        if (state.callPhase !== "active") {
          state.callSeconds = 0;
          callSetPhase("active");
          if (state.callTimer) clearInterval(state.callTimer);
          state.callTimer = setInterval(function () {
            state.callSeconds += 1;
            if (callSubEl) callSubEl.textContent = formatCallTime(state.callSeconds);
          }, 1000);
        }
      } else if (cs === "disconnected") {
        if (!state.callDisconnectTimer) {
          state.callDisconnectTimer = setTimeout(function () {
            state.callDisconnectTimer = null;
            if (state.callPc !== pc || state.callPhase === "idle") return;
            if (pc.connectionState === "disconnected" || pc.connectionState === "failed") {
              if (!callTryIceRestart(pc, callId)) callFinish("Call disconnected.");
            }
          }, CALL_DISCONNECT_GRACE_MS);
        }
      } else if (cs === "failed") {
        if (state.callDisconnectTimer) { clearTimeout(state.callDisconnectTimer); state.callDisconnectTimer = null; }
        if (!callTryIceRestart(pc, callId)) callFinish("Call disconnected.");
      }
    };
    pc.oniceconnectionstatechange = function () {
      if (state.callPc !== pc) return;
      if (pc.iceConnectionState === "failed") {
        if (state.callDisconnectTimer) { clearTimeout(state.callDisconnectTimer); state.callDisconnectTimer = null; }
        if (!callTryIceRestart(pc, callId)) callFinish("Call disconnected.");
      }
    };
    state.callPc = pc;
    return pc;
  }

  function attachCallMedia(pc) {
    if (state.callLocalStream) return Promise.resolve(state.callLocalStream);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return Promise.reject(new Error("Voice calling is not supported in this browser."));
    }
    return navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    }).then(function (stream) {
      state.callLocalStream = stream;
      stream.getTracks().forEach(function (track) { pc.addTrack(track, stream); });
      return stream;
    });
  }

  function flushCallIce() {
    var pc = state.callPc;
    if (!pc || !state.callRemoteSet) return Promise.resolve();
    var queued = state.callPendingIce.slice();
    state.callPendingIce = [];
    return queued.reduce(function (chain, c) {
      return chain.then(function () { return pc.addIceCandidate(c).catch(function () {}); });
    }, Promise.resolve());
  }

  function startCall() {
    if (state.callPhase !== "idle" || state.callStarting) return;
    if (!state.conversation) {
      // Voice calling needs a conversation for signaling - create one on demand.
      state.callStarting = true;
      updateCallButton();
      ensureVisitor(true)
        .then(function () {
          return api("/api/chat/widget/conversations", {
            method: "POST",
            body: JSON.stringify(Object.assign({
              sessionId: getSessionId(),
              name: state.visitorName || undefined,
              email: state.visitorEmail || undefined,
              subject: "Voice call",
              offline: state.agentsOnline === false,
              device: deviceLabel(),
              browser: browserLabel(),
            }, buildMetadata())),
          });
        })
        .then(function (d) {
          state.conversation = d.conversation;
          state.preChatDone = true;
          state.callStarting = false;
          applyView();
          connectStream();
          startCall();
        })
        .catch(function (e) {
          state.callStarting = false;
          updateCallButton();
          callShowNotice("Could not start the call." + (e && e.message ? " " + e.message : ""));
        });
      return;
    }
    state.callId = uuid();
    state.callSeconds = 0;
    state.callMuted = false;
    state.callSeq = 0;
    state.callRemoteSet = false;
    state.callSdpSent = false;
    state.callOfferer = false;
    state.callRestartAttempted = false;
    state.callLastOfferSdp = null;
    state.callLastAnswerSdp = null;
    state.callOutIce = [];
    callSetPhase("outgoing");
    sendCallSignal({ action: "invite", callId: state.callId });
    if (state.callRingTimer) clearTimeout(state.callRingTimer);
    state.callRingTimer = setTimeout(function () {
      if (state.callPhase === "outgoing") {
        sendCallSignal({ action: "end", callId: state.callId, reason: "timeout" });
        callFinish("No answer. Please try again later.");
      }
    }, 180000);
  }

  function acceptCall() {
    if (state.callPhase !== "incoming" || !state.callId) return;
    var callId = state.callId;
    callSetPhase("connecting");
    callStartConnectTimer(callId);
    callStartSyncTimer();
    var pc;
    try {
      pc = createCallPeer(callId);
    } catch (e) {
      sendCallSignal({ action: "decline", callId: callId });
      callFinish(e.message || "Calling unavailable.");
      return;
    }
    attachCallMedia(pc).then(function () {
      sendCallSignal({ action: "accept", callId: callId });
    }).catch(function (e) {
      sendCallSignal({ action: "decline", callId: callId, reason: "media_error" });
      callFinish(e && e.message ? e.message : "Could not access your microphone.");
    });
  }

  function hangupCall() {
    var callId = state.callId;
    if (state.callPhase === "incoming") {
      if (callId) sendCallSignal({ action: "decline", callId: callId });
      callFinish(null);
      return;
    }
    if (callId) sendCallSignal({ action: "end", callId: callId, durationSec: state.callSeconds });
    callFinish(null);
  }

  function toggleCallMute() {
    if (!state.callLocalStream) return;
    state.callMuted = !state.callMuted;
    state.callLocalStream.getAudioTracks().forEach(function (t) { t.enabled = !state.callMuted; });
    updateCallUi();
  }

  function handleCallSignal(sig) {
    var run = function () { return processCallSignal(sig); };
    state.callSignalChain = state.callSignalChain.then(run, run).catch(function () {});
    return state.callSignalChain;
  }

  function processCallSignal(sig) {
    if (!sig || !sig.action) return;
    if (sig.from === "visitor") return;
    var phase = state.callPhase;

    if (sig.action === "invite") {
      // Duplicate invite for the call already in progress - never decline it.
      if (state.callId === sig.callId) return;
      if (phase !== "idle") {
        sendCallSignal({ action: "decline", callId: sig.callId, reason: "busy" });
        return;
      }
      state.callId = sig.callId;
      state.callSeconds = 0;
      state.callMuted = false;
      state.callSeq = 0;
      state.callOfferer = false;
      state.callRestartAttempted = false;
      state.callLastOfferSdp = null;
      state.callLastAnswerSdp = null;
      callSetPhase("incoming");
      return;
    }

    if (!state.callId || sig.callId !== state.callId) return;

    if (sig.action === "accept") {
      if (phase !== "outgoing") return;
      if (state.callRingTimer) { clearTimeout(state.callRingTimer); state.callRingTimer = null; }
      callSetPhase("connecting");
      callStartConnectTimer(state.callId);
      callStartSyncTimer();
      var callId = state.callId;
      var pc;
      try {
        pc = createCallPeer(callId);
      } catch (e) {
        sendCallSignal({ action: "end", callId: callId, reason: "media_error" });
        callFinish(e.message || "Calling unavailable.");
        return;
      }
      return attachCallMedia(pc).then(function () {
        return callSendOffer(pc, callId, false);
      }).catch(function (e) {
        sendCallSignal({ action: "end", callId: callId, reason: "media_error" });
        callFinish(e && e.message ? e.message : "Could not access your microphone.");
      });
    }

    if (sig.action === "decline") {
      if (phase === "outgoing" || phase === "incoming" || phase === "connecting") {
        var declineMsg =
          sig.reason === "busy"
            ? "Support is on another call right now."
            : sig.reason === "no_agents"
            ? "No support agents are available right now. Please try again later."
            : sig.reason === "no_answer"
            ? "No answer. Please try again later."
            : "Call declined.";
        callFinish(declineMsg);
      }
      return;
    }

    if (sig.action === "offer") {
      var offerId = state.callId;
      var desc = JSON.parse(sig.sdp || "null");
      if (!desc) return;
      if (sig.sdp && state.callLastOfferSdp === sig.sdp) return;
      var existing = state.callPc;
      var prep;
      if (existing) {
        if (existing.signalingState === "have-remote-offer") return;
        if (existing.signalingState !== "stable") return;
        prep = Promise.resolve(existing);
      } else {
        try {
          var fresh = createCallPeer(offerId);
          prep = attachCallMedia(fresh).then(function () { return fresh; });
        } catch (e) {
          prep = Promise.reject(e);
        }
      }
      return prep.then(function (peer) {
        if (state.callPhase === "incoming") callSetPhase("connecting");
        if (!state.callConnectTimer && state.callPhase !== "active") {
          callStartConnectTimer(offerId);
          callStartSyncTimer();
        }
        state.callLastOfferSdp = sig.sdp || null;
        state.callSdpSent = false;
        state.callOutIce = [];
        return peer.setRemoteDescription(desc).then(function () {
          state.callRemoteSet = true;
          return flushCallIce();
        }).then(function () {
          return peer.createAnswer();
        }).then(function (answer) {
          return peer.setLocalDescription(answer);
        }).then(function () {
          return callWaitIce(peer, CALL_GATHER_TIMEOUT_MS);
        }).then(function () {
          var sdp = JSON.stringify(peer.localDescription);
          state.callOutIce = [];
          state.callSdpSent = true;
          sendCallSignal({ action: "answer", callId: offerId, sdp: sdp });
        });
      }).catch(function () {
        sendCallSignal({ action: "end", callId: offerId, reason: "negotiation_failed" });
        callFinish("Could not establish the call.");
      });
    }

    if (sig.action === "answer") {
      var pc3 = state.callPc;
      if (!pc3) return;
      if (sig.sdp && state.callLastAnswerSdp === sig.sdp) return;
      if (pc3.signalingState !== "have-local-offer") return;
      var desc3 = JSON.parse(sig.sdp || "null");
      if (!desc3) return;
      state.callLastAnswerSdp = sig.sdp || null;
      return pc3.setRemoteDescription(desc3).then(function () {
        state.callRemoteSet = true;
        return flushCallIce();
      }).catch(function () {
        sendCallSignal({ action: "end", callId: state.callId, reason: "negotiation_failed" });
        callFinish("Could not establish the call.");
      });
    }

    if (sig.action === "ice") {
      var list = sig.candidates && sig.candidates.length
        ? sig.candidates
        : sig.candidate
        ? [sig.candidate]
        : [];
      if (!list.length) return;
      var pc4 = state.callPc;
      if (pc4 && state.callRemoteSet) {
        return list.reduce(function (chain, c) {
          return chain.then(function () { return pc4.addIceCandidate(c).catch(function () {}); });
        }, Promise.resolve());
      }
      state.callPendingIce = state.callPendingIce.concat(list);
      return;
    }

    if (sig.action === "end") {
      callFinish(sig.reason === "busy" ? "Support is on another call right now." : null);
    }
  }

  /* ---------- public API ---------- */

  function init(userConfig) {
    state.config = Object.assign({}, DEFAULTS, userConfig || {});
    if (!state.config.baseUrl) state.config.baseUrl = window.location.origin;
    buildDom();
    ensureVisitor(true)
      .then(function () { connectVisitorStream(); })
      .catch(function () {});
    refreshStatus();
    maybeShowProactive();
  }

  window.DeskNaijaChat = {
    init: init,
    open: function () { if (!state.open) togglePanel(); },
    close: function () { if (state.open) togglePanel(); },
    call: function () {
      if (!state.open) togglePanel();
      startCall();
    },
  };

  var script = document.currentScript;
  if (script) {
    var scriptBaseUrl = script.getAttribute("data-base-url") ||
      (script.src ? new URL(script.src, window.location.href).origin : undefined);
    init({
      tenant: script.getAttribute("data-tenant") || undefined,
      primary: script.getAttribute("data-primary") || undefined,
      greeting: script.getAttribute("data-greeting") || undefined,
      baseUrl: scriptBaseUrl || undefined,
      prechat: script.getAttribute("data-prechat") !== "false",
    });
  }
})();