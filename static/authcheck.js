/*
 * authcheck.js — 前台「预览 + 登录门禁」探针（整合副本专用）。
 *
 * 行为（2026-11-26 用户定稿）：
 *   - 打开页面默认「预览模式」：可浏览模板、hover 播放封面、点开灯箱看样片、
 *     搜索/筛选分类。不强制跳转登录页。
 *   - 任何「编辑/操作」动作（选模板、换步骤、上传、改设置、生成、下载）在未登录时
 *     被拦截，弹出右上角 Magento 风格 SIGN IN 下拉框提示登录。
 *   - 登录成功把邮箱写入 localStorage（下次预填）；会话 Cookie 服务端 30 天持久化，
 *     下次打开无需再次登录。
 *   - 已登录：右上角显示「头像 + 积分余额」胶囊（2026-12-01 定稿，取代 11-26 的
 *     纯 MY ACCOUNT 按钮）；点开下拉菜单：客户信息（邮箱/套餐）、积分明细
 *     （可用/已用/总额度/每段消耗）、MY ACCOUNT、语言切换（小球图标），
 *     SIGN OUT 固定在菜单最底部。
 *   - 多语言（2026-12-01 定稿）：小球（globe）图标 + 6 种语言 English / 中文 /
 *     Français / Español / Italiano / Português，localStorage 持久化（jp_studio_lang）；
 *     未登录时右上角也有小球快捷切换；本组件内文案全部多语言。
 *   - 忘记密码：点击先弹英文提示（到 JP 官网重置），确认后再跳转。
 *
 * 红线：本脚本只调用 /api/me、/api/login、/api/logout，绝不在前端暴露任何口令/密钥。
 *      客户密码只经 POST /api/login 传给 Magento，前端不留痕。
 */
(function () {
  var HOST = location.origin;
  var state = { loggedIn: false, session: null, quota: null };

  /* ---------- 预览白名单：这些元素的交互在「未登录」时也放行 ---------- */
  var PREVIEW_OK = [
    "#tplSearch",           // 模板搜索框
    "#tplChips",            // 分类 chips
    ".tpl-thumb",           // 封面（hover 播放、点开灯箱）
    "[data-act='preview']", // 模板 ▶ 按钮
    "#tplLightbox",         // 样片灯箱
    "#photoLightbox",       // 上传图灯箱
    "#authGate"             // 右上角登录组件自身
  ];
  // 编辑操作：未登录点击这些即拦截并提示登录。
  var EDIT_SEL = "button, input, select, textarea, a[download], label, .drop, .rail-item, .ratios, .upload-pill, .setup-btn";

  function inPreview(el) {
    if (!el || !el.closest) return false;
    for (var i = 0; i < PREVIEW_OK.length; i++) {
      if (el.closest(PREVIEW_OK[i])) return true;
    }
    return false;
  }

  function attrEscape(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/"/g, "&quot;")
      .replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  /* ---------- 多语言（2026-12-01 定稿）：小球图标 + 6 种语言，localStorage 持久化 ---------- */
  var LANGS = [
    { code: "en", label: "English",   short: "EN" },
    { code: "zh", label: "中文",       short: "中文" },
    { code: "fr", label: "Français",  short: "FR" },
    { code: "es", label: "Español",   short: "ES" },
    { code: "it", label: "Italiano",  short: "IT" },
    { code: "pt", label: "Português", short: "PT" }
  ];
  var I18N = {
    en: {
      signin: "SIGN IN", email: "EMAIL", password: "PASSWORD", login: "LOGIN",
      signing: "SIGNING IN…", forgot: "FORGOT YOUR PASSWORD?",
      forgotMsg: "Your password is managed on the JanicePaper website.\n\nTo reset it, you'll be taken to JanicePaper.com, where you can recover your password using your registered email address.\n\nContinue to JanicePaper now?",
      hint: "Please sign in to continue editing.",
      create: "Please sign in to create your video.",
      need: "Please enter your email and password.",
      invalid: "Invalid email or password.",
      disabled: "This account has been disabled.",
      unavailable: "Sign-in service is temporarily unavailable. Please try again.",
      neterr: "Network error. Please try again.",
      acct: "MY ACCOUNT", credits: "credits", avail: "Available credits",
      used: "Used", total: "Total credits", perVideo: "per video",
      signout: "SIGN OUT", admin: "Administrator", langLabel: "Language",
      plan: "Plan", guest: "Account"
    },
    zh: {
      signin: "登 录", email: "邮箱", password: "密码", login: "登 录",
      signing: "登录中…", forgot: "忘记密码？",
      forgotMsg: "密码由 JanicePaper 官网管理。\n\n重置密码将跳转到 JanicePaper.com，使用注册邮箱即可找回。\n\n现在前往 JanicePaper 吗？",
      hint: "请先登录后再继续编辑。",
      create: "请先登录后再制作视频。",
      need: "请输入邮箱和密码。",
      invalid: "邮箱或密码不正确。",
      disabled: "该账号已被停用。",
      unavailable: "登录服务暂时不可用，请稍后再试。",
      neterr: "网络错误，请稍后再试。",
      acct: "我的账户", credits: "积分", avail: "可用积分",
      used: "已使用", total: "总额度", perVideo: "每段视频",
      signout: "退出登录", admin: "管理员", langLabel: "语言",
      plan: "套餐", guest: "账户"
    },
    fr: {
      signin: "CONNEXION", email: "E-MAIL", password: "MOT DE PASSE", login: "CONNEXION",
      signing: "CONNEXION…", forgot: "MOT DE PASSE OUBLIÉ ?",
      forgotMsg: "Votre mot de passe est géré sur le site JanicePaper.\n\nPour le réinitialiser, vous serez redirigé vers JanicePaper.com, où vous pourrez le récupérer avec votre adresse e-mail enregistrée.\n\nContinuer vers JanicePaper ?",
      hint: "Veuillez vous connecter pour continuer l'édition.",
      create: "Veuillez vous connecter pour créer votre vidéo.",
      need: "Veuillez saisir votre e-mail et votre mot de passe.",
      invalid: "E-mail ou mot de passe incorrect.",
      disabled: "Ce compte a été désactivé.",
      unavailable: "Le service de connexion est temporairement indisponible. Veuillez réessayer.",
      neterr: "Erreur réseau. Veuillez réessayer.",
      acct: "MON COMPTE", credits: "crédits", avail: "Crédits disponibles",
      used: "Utilisés", total: "Crédits totaux", perVideo: "par vidéo",
      signout: "DÉCONNEXION", admin: "Administrateur", langLabel: "Langue",
      plan: "Formule", guest: "Compte"
    },
    es: {
      signin: "INICIAR SESIÓN", email: "CORREO", password: "CONTRASEÑA", login: "ENTRAR",
      signing: "INICIANDO SESIÓN…", forgot: "¿OLVIDASTE TU CONTRASEÑA?",
      forgotMsg: "Tu contraseña se gestiona en el sitio web de JanicePaper.\n\nPara restablecerla, irás a JanicePaper.com, donde podrás recuperarla con tu correo electrónico registrado.\n\n¿Continuar a JanicePaper?",
      hint: "Inicia sesión para continuar editando.",
      create: "Inicia sesión para crear tu vídeo.",
      need: "Introduce tu correo y contraseña.",
      invalid: "Correo o contraseña incorrectos.",
      disabled: "Esta cuenta ha sido desactivada.",
      unavailable: "El servicio de inicio de sesión no está disponible temporalmente. Inténtalo de nuevo.",
      neterr: "Error de red. Inténtalo de nuevo.",
      acct: "MI CUENTA", credits: "créditos", avail: "Créditos disponibles",
      used: "Usados", total: "Créditos totales", perVideo: "por vídeo",
      signout: "CERRAR SESIÓN", admin: "Administrador", langLabel: "Idioma",
      plan: "Plan", guest: "Cuenta"
    },
    it: {
      signin: "ACCEDI", email: "E-MAIL", password: "PASSWORD", login: "ACCEDI",
      signing: "ACCESSO IN CORSO…", forgot: "PASSWORD DIMENTICATA?",
      forgotMsg: "La password è gestita sul sito JanicePaper.\n\nPer reimpostarla, verrai indirizzato a JanicePaper.com, dove potrai recuperarla con la tua e-mail registrata.\n\nContinuare su JanicePaper?",
      hint: "Accedi per continuare a modificare.",
      create: "Accedi per creare il tuo video.",
      need: "Inserisci e-mail e password.",
      invalid: "E-mail o password non corretti.",
      disabled: "Questo account è stato disattivato.",
      unavailable: "Servizio di accesso temporaneamente non disponibile. Riprova.",
      neterr: "Errore di rete. Riprova.",
      acct: "IL MIO ACCOUNT", credits: "crediti", avail: "Crediti disponibili",
      used: "Usati", total: "Crediti totali", perVideo: "per video",
      signout: "ESCI", admin: "Amministratore", langLabel: "Lingua",
      plan: "Piano", guest: "Account"
    },
    pt: {
      signin: "ENTRAR", email: "E-MAIL", password: "SENHA", login: "ENTRAR",
      signing: "ENTRANDO…", forgot: "ESQUECEU A SENHA?",
      forgotMsg: "Sua senha é gerenciada no site da JanicePaper.\n\nPara redefini-la, você será levado a JanicePaper.com, onde poderá recuperá-la com seu e-mail cadastrado.\n\nContinuar para a JanicePaper?",
      hint: "Entre para continuar editando.",
      create: "Entre para criar seu vídeo.",
      need: "Informe seu e-mail e senha.",
      invalid: "E-mail ou senha incorretos.",
      disabled: "Esta conta foi desativada.",
      unavailable: "Serviço de login temporariamente indisponível. Tente novamente.",
      neterr: "Erro de rede. Tente novamente.",
      acct: "MINHA CONTA", credits: "créditos", avail: "Créditos disponíveis",
      used: "Usados", total: "Créditos totais", perVideo: "por vídeo",
      signout: "SAIR", admin: "Administrador", langLabel: "Idioma",
      plan: "Plano", guest: "Conta"
    }
  };
  function lang() {
    var cur = "en";
    try { cur = localStorage.getItem("jp_studio_lang") || "en"; } catch (e) {}
    for (var i = 0; i < LANGS.length; i++) if (LANGS[i].code === cur) return cur;
    return "en";
  }
  function t(k) {
    var L = I18N[lang()] || I18N.en;
    var v = L[k];
    return v === undefined ? (I18N.en[k] !== undefined ? I18N.en[k] : k) : v;
  }
  /* 套餐等级名（2026-12-02）：session.plan 是稳定 key（wholesale/standard/trial），
     按当前界面语言显示，去掉后端 plan_label 里写死的中文「套餐」后缀。 */
  var PLAN_NAMES = {
    en: { wholesale: "Wholesale", standard: "Standard", trial: "Trial" },
    zh: { wholesale: "批发", standard: "标准", trial: "试用" },
    fr: { wholesale: "Grossiste", standard: "Standard", trial: "Essai" },
    es: { wholesale: "Mayorista", standard: "Estándar", trial: "Prueba" },
    it: { wholesale: "Ingrosso", standard: "Standard", trial: "Prova" },
    pt: { wholesale: "Atacado", standard: "Padrão", trial: "Teste" }
  };
  function planName(session) {
    var pk = (session && session.plan) || "";
    var names = PLAN_NAMES[lang()] || PLAN_NAMES.en;
    if (pk && names[pk]) return names[pk];
    /* 兜底：等级名按语言，去掉任何语言写死的「套餐/Plan/Formule」尾巴 */
    var label = String((session && session.plan_label) || "");
    return label.replace(/[\s　]*(套餐|Plan|Formule|Plan|Piano|Plano)\s*$/i, "").trim();
  }
  function setLang(l) {
    try { localStorage.setItem("jp_studio_lang", l); } catch (e) {}
    rerender();
    /* 图生视频工作室页面全量同步翻译（i18n-studio.js） */
    if (window.__jpApplyStudioLang) window.__jpApplyStudioLang();
  }

  /* ---------- 头像：邮箱散列取色 + 首字母 ---------- */
  var AVATAR_COLORS = ["#8a6d3b", "#3b6d8a", "#6d3b8a", "#3b8a5f", "#8a3b52", "#56607a", "#7a5433"];
  function avatarColor(seed) {
    var s = String(seed || "?"), h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return AVATAR_COLORS[h % AVATAR_COLORS.length];
  }
  function avatarHtml(seed, size) {
    var ch = String(seed || "?").trim().charAt(0).toUpperCase() || "?";
    return '<span style="display:inline-flex;align-items:center;justify-content:center;flex:none;' +
      'width:' + size + 'px;height:' + size + 'px;border-radius:50%;color:#fff;' +
      'background:' + avatarColor(seed) + ';font:600 ' + Math.round(size * 0.46) +
      'px Inter,system-ui,sans-serif">' + attrEscape(ch) + '</span>';
  }

  function rerender() {
    if (state.loggedIn) renderSignedIn(state.session, state.quota);
    else renderSignedOut();
  }

  /* ---------- 忘记密码：先弹英文提示，确认后到 JP 官网重置 ---------- */
  var JP_FORGOT_URL = "https://www.janicepaper.com/customer/account/forgotpassword/";
  function forgotPassword(ev) {
    if (ev) ev.preventDefault();
    var ok = window.confirm(t("forgotMsg"));
    if (ok) window.open(JP_FORGOT_URL, "_blank", "noopener");
  }
  window.__jpForgotPassword = forgotPassword;

  /* ---------- 右上角组件 ---------- */
  function ensureAuthUI() {
    var existing = document.getElementById("authGate");
    if (existing) return existing;
    var header = document.querySelector("header.top") || document.body;
    var box = document.createElement("div");
    box.id = "authGate";
    box.style.cssText = "position:relative;margin-left:auto;display:flex;align-items:center;gap:10px;" +
      "font:500 13px Inter,system-ui,sans-serif;color:var(--ink,#221f1b)";
    header.appendChild(box);
    return box;
  }

  /* ---------- 小球（globe）图标 + 语言选择 ---------- */
  function globeSvg(size) {
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" ' +
      'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="10"/><path d="M2 12h20"/>' +
      '<path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>';
  }
  // 竖排语言列表（母语名 + 当前语言对勾）：小球按钮点开的弹层与
  // 账户下拉里 Language 行展开的子菜单共用
  function langListHtml() {
    var cur = lang(), rows = "";
    for (var i = 0; i < LANGS.length; i++) {
      var L = LANGS[i], on = L.code === cur;
      rows += '<button type="button" data-setlang="' + L.code + '" style="' +
        'width:100%;display:flex;align-items:center;justify-content:space-between;padding:8px 10px;margin-bottom:2px;' +
        'border:1px solid ' + (on ? 'var(--ink,#221f1b)' : 'transparent') + ';border-radius:3px;' +
        'background:' + (on ? 'var(--paper,#faf7f0)' : 'transparent') + ';cursor:pointer;' +
        'color:' + (on ? 'var(--ink,#221f1b)' : 'var(--ink-2,#6b655c)') + ';text-align:left;' +
        'font:500 13px Inter,system-ui,sans-serif">' + attrEscape(L.label) +
        (on ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" ' +
          'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>' : '') +
        '</button>';
    }
    return rows;
  }

  function bindLangToggles(root) {
    (root || document).querySelectorAll("[data-setlang]").forEach(function (b) {
      b.addEventListener("click", function (e) {
        e.preventDefault(); e.stopPropagation();
        setLang(b.getAttribute("data-setlang"));
      });
    });
  }

  function renderSignedOut() {
    var box = ensureAuthUI();
    var remembered = "";
    try { remembered = localStorage.getItem("jp_studio_email") || ""; } catch (e) {}
    box.innerHTML =
      '<div style="position:relative;display:flex;align-items:center;margin-right:8px">' +
      '<button type="button" id="langMini" aria-label="Language" title="' + attrEscape(t("langLabel")) + '" style="' +
        'display:flex;align-items:center;padding:9px 10px;border:1px solid var(--line-strong,#ded7ca);' +
        'border-radius:3px;background:transparent;cursor:pointer;color:var(--ink-2,#6b655c)">' +
        globeSvg(15) + '</button>' +
      '<div id="langDrop" hidden style="position:absolute;top:calc(100% + 8px);right:0;z-index:70;width:180px;padding:8px;' +
        'background:var(--surface,#fff);border:1px solid var(--line-strong,#ded7ca);border-radius:4px;' +
        'box-shadow:0 8px 26px rgba(34,31,27,.13)">' + langListHtml() + '</div>' +
      '</div>' +
      '<button type="button" id="siBtn" aria-label="Sign in" style="' +
        'display:flex;align-items:center;gap:7px;padding:8px 14px;border:1px solid var(--line-strong,#ded7ca);' +
        'border-radius:3px;background:transparent;cursor:pointer;font:600 12px Inter,system-ui,sans-serif;' +
        'letter-spacing:.08em;color:var(--ink,#221f1b)">' +
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"/>' +
        '<path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>' + attrEscape(t("signin")) + '</button>' +
      '<div id="siDrop" hidden style="' +
        'position:absolute;top:calc(100% + 8px);right:0;z-index:60;width:300px;padding:18px;' +
        'background:var(--surface,#fff);border:1px solid var(--line-strong,#ded7ca);border-radius:4px;' +
        'box-shadow:0 8px 26px rgba(34,31,27,.13)">' +
        '<div id="siHint" hidden style="margin:0 0 12px;padding:8px 10px;border-radius:3px;' +
        'background:#f4efe6;color:#6b5b3e;font:500 12px Inter,system-ui,sans-serif;line-height:1.5">' +
        attrEscape(t("hint")) + '</div>' +
        '<label style="display:block;font:600 10px Inter,system-ui,sans-serif;letter-spacing:.12em;' +
        'text-transform:uppercase;color:var(--ink-2,#6b655c);margin-bottom:6px">' + attrEscape(t("email")) + '</label>' +
        '<input id="siEmail" type="email" autocomplete="username" placeholder="you@example.com" value="' +
        attrEscape(remembered) + '" style="width:100%;box-sizing:border-box;padding:10px 11px;margin-bottom:12px;' +
        'border:1px solid var(--line-strong,#ded7ca);border-radius:3px;background:var(--surface,#fff);' +
        'color:var(--ink,#221f1b);font:14px Inter,system-ui,sans-serif;outline:none">' +
        '<label style="display:block;font:600 10px Inter,system-ui,sans-serif;letter-spacing:.12em;' +
        'text-transform:uppercase;color:var(--ink-2,#6b655c);margin-bottom:6px">' + attrEscape(t("password")) + '</label>' +
        '<input id="siPw" type="password" autocomplete="current-password" style="width:100%;box-sizing:border-box;' +
        'padding:10px 11px;margin-bottom:14px;border:1px solid var(--line-strong,#ded7ca);border-radius:3px;' +
        'background:var(--surface,#fff);color:var(--ink,#221f1b);font:14px Inter,system-ui,sans-serif;outline:none">' +
        '<button type="button" id="siSubmit" style="width:100%;padding:11px;border:1px solid var(--ink,#221f1b);' +
        'border-radius:3px;background:var(--ink,#221f1b);color:#f7f4ee;cursor:pointer;' +
        'font:600 13px Inter,system-ui,sans-serif;letter-spacing:.06em">' + attrEscape(t("login")) + '</button>' +
        '<div id="siErr" hidden style="margin-top:10px;font:500 12px Inter,system-ui,sans-serif;color:#a44a3f"></div>' +
        '<div style="margin:14px 0 12px;text-align:center">' +
        '<a href="' + JP_FORGOT_URL + '" id="siForgot" ' +
        'style="font:500 11px Inter,system-ui,sans-serif;letter-spacing:.05em;color:var(--ink-2,#6b655c)">' +
        attrEscape(t("forgot")) + '</a></div>' +
        '<div style="border-top:1px solid var(--line,#efe9dd);padding-top:12px">' +
        '<div style="font:600 10px Inter,system-ui,sans-serif;letter-spacing:.12em;text-transform:uppercase;' +
        'color:var(--ink-2,#6b655c);margin-bottom:8px">' + attrEscape(t("langLabel")) + '</div>' +
        langListHtml() + '</div>' +
      '</div>';
    bindSignIn();
    bindLangToggles();
    var mini = document.getElementById("langMini");
    var ld = document.getElementById("langDrop");
    if (mini) mini.addEventListener("click", function (e) {
      e.preventDefault(); e.stopPropagation();
      if (ld) ld.hidden = !ld.hidden;
    });
    if (mini && ld) document.addEventListener("click", function (e) {
      if (ld.hidden) return;
      var wrap = mini.parentNode;
      if (wrap && !wrap.contains(e.target)) ld.hidden = true;
    });
  }

  function renderSignedIn(session, quota) {
    var box = ensureAuthUI();
    var isAdmin = session && session.is_admin;
    // 2026-12-01 定稿（分体式）：积分独立成「✦ 数量」胶囊放在头像前面（参照
    // 截图里的 ✦ 1.4万 样式），头像胶囊只放头像+箭头；两者点开同一个下拉菜单
    // （客户信息、积分明细、My Account、语言小球、SIGN OUT 固定最底部）。
    var email = (session && session.email) || "";
    var seed = email || "admin";
    var avail = quota && isFinite(quota.available) ? quota.available : null;
    var cap = quota && isFinite(quota.cap) ? quota.cap : null;
    var used = quota && isFinite(quota.used) ? quota.used : null;
    var perVideo = 20;

    function sparkleSvg(size) {
      return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="currentColor" ' +
        'aria-hidden="true"><path d="M12 2l2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6z"/></svg>';
    }

    // 积分胶囊（✦ + 数字），独立于头像，放在头像前面
    var creditsPill = (isAdmin || avail === null) ? "" :
      '<button type="button" id="credPill" aria-label="Credits" title="' + attrEscape(t("avail")) + '" style="' +
        'display:flex;align-items:center;gap:6px;padding:8px 13px;border:1px solid var(--line-strong,#ded7ca);' +
        'border-radius:999px;background:transparent;cursor:pointer;font:700 12px Inter,system-ui,sans-serif;' +
        'letter-spacing:.02em;color:var(--ink,#221f1b)">' +
        '<span style="display:inline-flex;color:var(--ink,#221f1b)">' + sparkleSvg(13) + '</span>' +
        attrEscape(avail) + '</button>';

    var chipLabel = isAdmin ? attrEscape(t("admin")) : attrEscape(t("guest"));

    var dropInner = isAdmin
      ? '<div style="display:flex;align-items:center;gap:12px">' + avatarHtml(seed, 40) +
        '<div><div style="font:600 13px Inter,system-ui,sans-serif;color:var(--ink,#221f1b)">' +
        attrEscape(t("admin")) + '</div></div></div>'
      : '<div style="display:flex;align-items:center;gap:12px">' + avatarHtml(seed, 40) +
        '<div style="min-width:0"><div style="font:600 13px Inter,system-ui,sans-serif;color:var(--ink,#221f1b);' +
        'overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + attrEscape(email) + '</div>' +
        '<div style="font:500 11px Inter,system-ui,sans-serif;color:var(--ink-2,#6b655c);margin-top:2px">' +
        attrEscape(planName(session)) + '</div></div></div>' +
        '<div style="margin-top:14px;padding:12px;border:1px solid var(--line,#efe9dd);border-radius:4px;' +
        'background:var(--paper,#faf7f0)">' +
        '<div style="display:flex;justify-content:space-between;align-items:baseline">' +
        '<span style="font:600 10px Inter,system-ui,sans-serif;letter-spacing:.12em;text-transform:uppercase;' +
        'color:var(--ink-2,#6b655c)">' + attrEscape(t("avail")) + '</span>' +
        '<span style="font:700 20px Inter,system-ui,sans-serif;color:var(--ink,#221f1b)">' +
        attrEscape(avail === null ? "—" : avail) +
        ' <span style="font:500 11px Inter,system-ui,sans-serif;color:var(--ink-2,#6b655c)">' +
        attrEscape(t("credits")) + '</span></span></div>' +
        '<div style="margin-top:8px;font:500 11px Inter,system-ui,sans-serif;color:var(--ink-2,#6b655c);' +
        'line-height:1.7">' + attrEscape(t("total")) + ': ' + attrEscape(cap === null ? "—" : cap) +
        ' &nbsp;·&nbsp; ' + attrEscape(t("used")) + ': ' + attrEscape(used === null ? "—" : used) + '<br>' +
        attrEscape(t("perVideo")) + ': ' + attrEscape(perVideo) + ' ' + attrEscape(t("credits")) + '</div></div>';

    box.innerHTML =
      creditsPill +
      '<button type="button" id="acctChip" aria-label="Account" style="' +
        'display:flex;align-items:center;padding:3px;border:1px solid var(--line-strong,#ded7ca);' +
        'border-radius:999px;background:transparent;cursor:pointer;color:var(--ink,#221f1b)">' +
        avatarHtml(seed, 26) +
        (isAdmin || avail === null ? '<span style="font:600 12px Inter,system-ui,sans-serif;letter-spacing:.02em;margin:0 8px 0 6px">' +
          chipLabel + '</span>' : '') +
      '</button>' +
      '<div id="acctDrop" hidden style="' +
        'position:absolute;top:calc(100% + 8px);right:0;z-index:60;width:300px;padding:18px;' +
        'background:var(--surface,#fff);border:1px solid var(--line-strong,#ded7ca);border-radius:4px;' +
        'box-shadow:0 8px 26px rgba(34,31,27,.13)">' +
        dropInner +
        '<a href="/account.html" id="acctBtn" style="display:flex;align-items:center;justify-content:space-between;' +
        'margin-top:14px;padding:11px 12px;border:1px solid var(--line-strong,#ded7ca);border-radius:3px;' +
        'text-decoration:none;color:var(--ink,#221f1b);font:600 12px Inter,system-ui,sans-serif;letter-spacing:.06em">' +
        attrEscape(t("acct")) +
        '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></a>' +
        '<div style="border-top:1px solid var(--line,#efe9dd);margin-top:14px;padding-top:12px">' +
        '<button type="button" id="langRow" aria-label="Language" style="' +
        'width:100%;display:flex;align-items:center;justify-content:space-between;padding:10px 12px;' +
        'border:1px solid var(--line-strong,#ded7ca);border-radius:3px;background:transparent;cursor:pointer;' +
        'color:var(--ink,#221f1b);font:600 12px Inter,system-ui,sans-serif;letter-spacing:.04em">' +
        '<span style="display:inline-flex;align-items:center;gap:9px">' + globeSvg(14) +
        attrEscape(t("langLabel")) + '</span>' +
        '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>' +
        '</button>' +
        '<div id="langSub" hidden style="margin-top:8px;padding:6px;border:1px solid var(--line,#efe9dd);' +
        'border-radius:3px;background:var(--paper,#faf7f0)">' + langListHtml() + '</div></div>' +
        '<div style="border-top:1px solid var(--line,#efe9dd);margin-top:12px;padding-top:12px">' +
        '<button type="button" id="soBtn" aria-label="Sign out" style="' +
        'width:100%;display:flex;align-items:center;justify-content:center;gap:7px;padding:11px;' +
        'border:1px solid var(--ink,#221f1b);border-radius:3px;background:#2e2a25;color:#f7f4ee;cursor:pointer;' +
        'font:600 12px Inter,system-ui,sans-serif;letter-spacing:.08em">' +
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 17l5-5-5-5"/>' +
        '<path d="M15 12H3"/><path d="M14 3h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5"/></svg>' +
        attrEscape(t("signout")) + '</button></div>' +
      '</div>';
    var chip = document.getElementById("acctChip");
    var drop = document.getElementById("acctDrop");
    chip.addEventListener("click", function (e) {
      e.preventDefault();
      drop.hidden = !drop.hidden;
    });
    var cp = document.getElementById("credPill");
    if (cp) cp.addEventListener("click", function (e) {
      e.preventDefault();
      drop.hidden = !drop.hidden;
    });
    var lrow = document.getElementById("langRow");
    var lsub = document.getElementById("langSub");
    if (lrow && lsub) lrow.addEventListener("click", function (e) {
      e.preventDefault();
      lsub.hidden = !lsub.hidden;
    });
    document.addEventListener("click", function (e) {
      if (drop.hidden) return;
      var gate = document.getElementById("authGate");
      if (gate && !gate.contains(e.target)) drop.hidden = true;
    });
    document.getElementById("soBtn").addEventListener("click", function () {
      fetch(HOST + "/api/logout", { method: "POST", credentials: "same-origin" })
        .finally(function () { location.href = "/"; }); // 退出后回到预览模式
    });
    bindLangToggles();
  }

  function bindSignIn() {
    var btn = document.getElementById("siBtn");
    var drop = document.getElementById("siDrop");
    var hint = document.getElementById("siHint");
    var email = document.getElementById("siEmail");
    var pw = document.getElementById("siPw");
    var err = document.getElementById("siErr");
    btn.addEventListener("click", function (e) {
      e.preventDefault();
      drop.hidden = !drop.hidden;
      if (!drop.hidden) { err.hidden = true; (email.value ? pw : email).focus(); }
    });
    document.addEventListener("click", function (e) {
      if (drop.hidden) return;
      var gate = document.getElementById("authGate");
      if (gate && !gate.contains(e.target)) drop.hidden = true;
    });
    function submit() {
      var em = email.value.trim();
      var pass = pw.value;
      err.hidden = true;
      if (!em || !pass) {
        err.textContent = t("need"); err.hidden = false; return;
      }
      var sub = document.getElementById("siSubmit");
      sub.disabled = true; sub.textContent = t("signing");
      fetch(HOST + "/api/login", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: em, password: pass })
      }).then(function (r) {
        if (r.ok) {
          try { localStorage.setItem("jp_studio_email", em); } catch (e2) {}
          location.reload();
          return null;
        }
        return r.json().catch(function () { return {}; }).then(function (j) {
          var msg = j.error || "";
          var text = /停用|disabled/i.test(msg) ? t("disabled")
            : /暂时不可用|unavailable/i.test(msg) ? t("unavailable")
            : t("invalid");
          err.textContent = text; err.hidden = false;
          sub.disabled = false; sub.textContent = t("login");
        });
      }).catch(function () {
        err.textContent = t("neterr"); err.hidden = false;
        sub.disabled = false; sub.textContent = t("login");
      });
    }
    document.getElementById("siSubmit").addEventListener("click", submit);
    var forgot = document.getElementById("siForgot");
    if (forgot) forgot.addEventListener("click", forgotPassword);
    [email, pw].forEach(function (el) {
      el.addEventListener("keydown", function (e) { if (e.key === "Enter") submit(); });
    });
    // 被 Edit 拦截时由此函数弹出提示
    window.__jpPromptLogin = function (message) {
      renderSignedOut();
      var d = document.getElementById("siDrop");
      var h = document.getElementById("siHint");
      if (d) { d.hidden = false; if (h) { h.textContent = message || t("hint"); h.hidden = false; } }
      var pe = document.getElementById("siEmail");
      if (pe) pe.focus();
    };
  }

  /* ---------- 预览门禁：捕获阶段拦截编辑操作 ---------- */
  var gateInstalled = false;
  function installGate() {
    if (gateInstalled) return;
    gateInstalled = true;
    function onEdit(e) {
      if (state.loggedIn) return;                  // 已登录 → 全部放行
      if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
      var el = e.target;
      if (!el) return;
      if (el.nodeType === 3) el = el.parentNode;   // 文本节点
      if (inPreview(el)) return;                   // 预览白名单 → 放行
      if (!el.closest || !el.closest(EDIT_SEL)) return; // 非交互元素 → 放行
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (typeof window.__jpPromptLogin === "function") {
        window.__jpPromptLogin(t("create"));
      }
    }
    document.addEventListener("click", onEdit, true);
    document.addEventListener("keydown", onEdit, true);
  }

  /* ---------- 身份探测 ---------- */
  function applyState(loggedIn, session, quota) {
    state.loggedIn = loggedIn; state.session = session || null; state.quota = quota || null;
    document.documentElement.setAttribute("data-auth", loggedIn ? "in" : "out");
    if (loggedIn) {
      renderSignedIn(session, quota);
      // boot 在探针前已按默认预览态启动（不建会话）；探测到已登录后补建，
      // 保证上传/生成可用。未登录时绝不调用。
      try {
        if (window.__studio && typeof window.__studio.ensureSession === "function") {
          window.__studio.ensureSession().catch(function () {});
        }
      } catch (e) {}
    } else renderSignedOut();
    installGate();
  }

  function check() {
    // 登录页/记录页本身不做门禁（记录页有自己的访问口令逻辑）
    if (location.pathname === "/login.html" || location.pathname === "/records.html") return;
    fetch(HOST + "/api/me", { method: "GET", headers: { "Accept": "application/json" },
      credentials: "same-origin" })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        if (!res.ok || (res.j && res.j.error)) { applyState(false); return; }
        applyState(true, res.j.session, res.j.quota);
      })
      .catch(function () { applyState(false); });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", check);
  else check();
})();
