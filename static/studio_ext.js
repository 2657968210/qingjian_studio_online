/* ============================================================================
   studio_ext.js —— 模板智能推荐（账号版 / 线上单视频裁剪版，2026-11-30）
   本版范围（用户 2026-11-30 定稿）：
     · 只在 Step1 模板库加一个「Need help choosing? / Help Me Choose」入口；
     · Step2 上传区下加推荐区：开关 + 用途(可选) + Recommend Templates → 最多 3 张卡；
     · 每张卡一个 Use Template（单选，点一个就定）+ Preview；
     · 采纳后走主台 chooseTemplate 应用模板，并自动进入 Step3。
     · 之后完全走主台原本流程：Step3→Step4→生成→单个结果卡（一次只出 1 个视频）。
   明确不做（相对本地原台的减法）：
     · 不调 AI 识图 /api/recommend/vision（纯规则打分，category 恒 null）；
     · 无多选、无 Step4 批量清单、无 Create N videos、无 Step5 多结果卡；
     · 不改主台 generate / render 任何既有逻辑。
   依赖：window.__studio 的 ST / RATIOS / goStep / gotoStep3 / chooseTemplate / toast / openTplPreview；
         window.RECOMMEND_DATA / window.Recommend（纯数据 + 纯规则引擎，均不调后端）。
   面向客户文案为英文（与主台全站一致）；注释为中文便于本地维护。
   ========================================================================== */
(function () {
  'use strict';

  var S = window.__studio || {};
  var D = window.RECOMMEND_DATA || { templates: [], usage_options: [], weights: {}, thresholds: {} };
  var R = window.Recommend || null;
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };

  var profileById = {}, tplFullById = {};
  D.templates.forEach(function (t) { profileById[t.id] = t; });

  var EXT = {
    ready: false,
    helpIntent: false,   // 从 Step1「Help Me Choose」进入
    entryFrom1: false,   // 本次进入 Step2 来自 Step1（决定推荐开关默认值）
    recOn: false,
    usage: 'unknown',
    recIds: []           // 本批推荐 TopN 的 id
  };

  /* 用途选项英文文案（数据文件里 label 是中文，客户界面全英文） */
  var USAGE_EN = {
    unknown:          'Not sure \u2014 skip',
    product_showcase: 'Product Showcase',
    new_arrival:      'New Launch',
    palette:          'Color Inspiration',
    collection:       'Product Collection'
  };

  function uniq(a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function toast(msg, ms) { if (S.toast) S.toast(msg, ms || 3000); }

  /* 把自动识别的设计名映射为内容角色标签（引擎 need 维度所需）。
     账号版上传后主台可能已填 ST.labels；无则给宽松默认，靠数量/比例/用途打分区分。 */
  function labelToTags(label) {
    var s = String(label || '').toLowerCase(), out = [];
    if (/invitation|card|suite|stationery|save.?the.?date/.test(s)) out.push('full_product');
    if (/sign|seating|table|welcome|number/.test(s)) out.push('signage');
    if (/menu|decor|centrepiece|centerpiece|vase|flower|floral/.test(s)) out.push('decor');
    if (/swatch|palette|colour|color/.test(s)) out.push('color_card');
    if (/detail|close|texture|foil|emboss/.test(s)) out.push('detail');
    if (/scene|flat.?lay|layout/.test(s)) out.push('scene');
    if (!out.length) out.push('full_product');
    return out;
  }

  /* 聚合引擎输入 a：复用 v4 口径，category 恒 null（不识图，纯规则）。 */
  function buildInput() {
    var ST = S.ST || {};
    var photos = ST.photos || [];
    var labels = ST.labels || [];
    var tags = [];
    labels.forEach(function (l) { if (l) tags = tags.concat(labelToTags(l)); });
    if (!tags.length) tags = ['full_product', 'scene', 'color_card'];
    return {
      count: photos.length,
      component_count: Math.max(1, photos.length),
      tags: uniq(tags),
      clarity: 90,
      soft_count: 0,
      palette_coordinated: true,
      usage: EXT.usage,
      category: null,               // 账号版不搬识图端点 → 不启用内容类别强规则
      ratio: ST.ratio || '9:16',
      decodable: true, subject_intact: true, text_protected: true
    };
  }

  function templateName(id) {
    var t = tplFullById[id] || profileById[id];
    return t ? t.name : id;
  }

  /* ============================================================================
     Step 1 · Help Me Choose 入口
     ========================================================================== */
  function bindHelpEntry() {
    var btn = $('#btnHelpChoose');
    if (btn) btn.addEventListener('click', function () {
      EXT.helpIntent = true;
      EXT.entryFrom1 = true;
      if (S.goStep) S.goStep(2);       // Help 入口直接进 Step2，推荐开关默认开
    });
    // 从 Step1 正常进入（点 Next: Upload Photos）→ 记录来源但推荐开关默认关
    var next = $('#btnToStep2');
    if (next) next.addEventListener('click', function () {
      EXT.entryFrom1 = true;
    }, true);
  }

  /* ============================================================================
     Step 2 · 推荐开关 + 用途 + 推荐卡
     ========================================================================== */
  function syncRecUI() {
    var on = EXT.recOn;
    var t = $('#recToggle'); if (t) t.checked = on;
    var c = $('#recControls'); if (c) c.hidden = !on;
    var cards = $('#recCards'); if (cards && !on) cards.innerHTML = '';
    var b = $('#btnRecommend');
    if (b) b.disabled = !on || !(S.ST && S.ST.photos || []).length;
    var st = $('#recStatus');
    if (st && !on) st.textContent = '';
    if (st && on && !(S.ST && S.ST.photos || []).length)
      st.textContent = 'Upload photos first, then press Recommend Templates.';
  }

  /* 进入 Step2 时按来源设默认开关值：Help 进入=开；自选模板进入=关；回退不重置 */
  function onStep2Shown() {
    if (EXT.entryFrom1) {
      EXT.recOn = !!EXT.helpIntent;
      EXT.helpIntent = false;
      EXT.entryFrom1 = false;
    }
    syncRecUI();
  }

  function bindStep2() {
    var t = $('#recToggle');
    if (t) t.addEventListener('change', function () { EXT.recOn = t.checked; syncRecUI(); });
    var u = $('#recUsage');
    if (u) u.addEventListener('change', function () { EXT.usage = u.value; });
    var btn = $('#btnRecommend');
    if (btn) btn.addEventListener('click', doRecommend);

    // 上传/删除照片后：只更新按钮可用态，不自动推荐
    var photosEl = $('#photos');
    if (photosEl && window.MutationObserver) {
      var t0 = null;
      new MutationObserver(function () { clearTimeout(t0); t0 = setTimeout(syncRecUI, 200); })
        .observe(photosEl, { childList: true });
    }
    var s2 = $('#step2');
    if (s2 && window.MutationObserver) {
      var wasHidden = s2.hidden;
      new MutationObserver(function () {
        if (wasHidden && !s2.hidden) onStep2Shown();
        wasHidden = s2.hidden;
      }).observe(s2, { attributes: true, attributeFilter: ['hidden'] });
    }
  }

  /* ---- 推荐主流程：点击 Recommend Templates（纯规则，同步出卡，不锁 Next） ---- */
  function doRecommend() {
    if (!R || !EXT.ready) return;
    var ST = S.ST || {};
    if (!(ST.photos || []).length) { toast('Upload photos first.'); return; }
    var btn = $('#btnRecommend'); if (btn) btn.disabled = true;
    var st = $('#recStatus');
    var box = $('#recCards'); if (box) box.innerHTML = '';
    EXT.recIds = [];

    var a = buildInput();
    var res = R.recommend(a, 3);
    EXT.recIds = res.picked.map(function (p) { return p.id; });
    renderCards(a, res);

    if (btn) btn.disabled = false;
    if (st) st.textContent = 'Recommended for your photos \u2014 pick one to continue, or choose any template yourself.';
  }

  /* ---- 推荐卡渲染（缩略图 + 名称 + 一句理由 + Use Template + Preview） ---- */
  function renderCards(a, res) {
    var box = $('#recCards');
    if (!box) return;
    if (!res.picked.length) {
      box.innerHTML = '<div class="rec-none">No template cleared the filter for this set. ' +
        'Try a different purpose, or pick a template yourself in Step 1 &mdash; nothing is locked.</div>';
      return;
    }
    var html = '<div class="rec-grid-title">Recommended for Your Photos</div><div class="rec-grid">';
    res.picked.forEach(function (p) {
      var t = tplFullById[p.id] || {};
      var name = t.name || templateName(p.id);
      var cover = t.cover || '';
      html += '<div class="rec-tcard" data-rec="' + esc(p.id) + '">' +
        '<div class="rec-thumb" data-preview="' + esc(p.id) + '" title="Click to preview">' +
          (cover ? '<video src="' + esc(cover) + '"' + (t.poster ? ' poster="' + esc(t.poster) + '"' : '') +
            ' muted loop playsinline preload="metadata"></video>' : '') +
          '<span class="rec-badge">Template preview</span>' +
          '<span class="rec-play">&#9654;</span>' +
        '</div>' +
        '<div class="rec-tname">' + esc(name) + '</div>' +
        '<div class="rec-treason">' + esc(R.reason(profileById[p.id] || {}, a)) + '</div>' +
        '<div class="rec-tbtns">' +
          '<button type="button" class="btn btn-primary rec-use-btn" data-use="' + esc(p.id) + '">Use Template</button>' +
          '<button type="button" class="btn btn-quiet" data-preview="' + esc(p.id) + '">Preview</button>' +
        '</div>' +
      '</div>';
    });
    html += '</div>';
    box.innerHTML = html;

    $$('#recCards [data-use]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); adoptTemplate(b.getAttribute('data-use')); });
    });
    $$('#recCards [data-preview]').forEach(function (el) {
      el.addEventListener('click', function (e) {
        e.stopPropagation();
        if (S.openTplPreview) S.openTplPreview(el.getAttribute('data-preview'));
      });
    });
  }

  /* ---- 采纳单个推荐模板 ----
     走主台 chooseTemplate(id) 应用模板（设 ST.template + 比例默认 + 重渲染），
     然后自动跳 Step3。后续生成完全交给主台，一次只出 1 个视频。 */
  function adoptTemplate(id) {
    var t = tplFullById[id];
    if (!t || !S.ST) { toast('Template unavailable \u2014 please pick one in Step 1.'); return; }
    if (S.chooseTemplate) {
      S.chooseTemplate(id);
    } else {
      // 兜底：主台未暴露 chooseTemplate 时手动套用（正常情况下不会发生）
      S.ST.template = t;
      if (S.RATIOS && S.RATIOS[0]) { S.ST.ratio = S.RATIOS[0].id; S.ST.ratioPinned = false; }
    }
    toast(t.name + ' selected \u2014 continuing.');
    if (S.gotoStep3) S.gotoStep3(); else if (S.goStep) S.goStep(3);
  }

  /* ---------------- 初始化 ---------------- */
  async function fetchTemplates() {
    try {
      var r = await fetch('/api/templates');
      var j = await r.json();
      (j.templates || []).forEach(function (t) { tplFullById[t.id] = t; });
    } catch (e) { /* 画像里仍有 id/name，退化为只读展示 */ }
  }

  function buildUsageOptions() {
    var u = $('#recUsage');
    if (!u) return;
    var opts = (D.usage_options || []).slice();
    opts.sort(function (a, b) { return (a.id === 'unknown' ? -1 : 0) - (b.id === 'unknown' ? -1 : 0); });
    u.innerHTML = opts.map(function (o) {
      return '<option value="' + esc(o.id) + '"' + (EXT.usage === o.id ? ' selected' : '') + '>' +
        esc(USAGE_EN[o.id] || o.label) + '</option>';
    }).join('');
  }

  async function init() {
    // 等主台 boot() 暴露 window.__studio
    for (var k = 0; k < 60 && !(window.__studio && window.__studio.ST); k++) await sleep(100);
    S = window.__studio;
    if (!S || !S.ST || !R) return;
    await fetchTemplates();
    EXT.ready = true;

    var box = $('#recommendBox');
    if (box) box.hidden = false;   // 模块常驻 Step2（开关决定内容显隐）
    buildUsageOptions();
    bindHelpEntry();
    bindStep2();
    syncRecUI();

    // 暴露给本地验证脚本
    window.__studio_ext = {
      EXT: EXT, doRecommend: doRecommend, adoptTemplate: adoptTemplate,
      renderCards: renderCards, syncRecUI: syncRecUI, buildInput: buildInput
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
