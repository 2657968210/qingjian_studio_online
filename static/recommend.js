/* 推荐引擎 JS 版 — 忠实复刻 v4 (recommend_engine_test.py) 的硬筛选 + 5维打分 + 多样性排序。
   2026-11-17：新增「内容类别」强规则（识图 /api/recommend/vision 输出 category）——
     invitation_product    纯请柬/纸品产品   → 产品展示类模板
     wedding_palette_scene 婚礼色系场景搭配   → 婚礼灵感 / 颜色搭配类
     multi_collection      多款合集          → Collection Showcase / Top 款
   类别存在时与客观分 7:3 融合；硬筛选仍保留（数量不足照旧淘汰），客户在环。
   只读内嵌的 window.RECOMMEND_DATA（主台本地接入，不碰线上/内网），不调后端。 */
(function (global) {
  'use strict';
  var D = global.RECOMMEND_DATA;
  var W = D.weights;                 // {usage:30,content:25,count:20,composition:15,clarity:10}
  var PREFER = D.thresholds.prefer;  // 80
  var BACKUP = D.thresholds.backup;  // 65
  var COLOR_ROLES = {color_card:1, colorful:1, scene:1, color:1};
  var TAG_ALIAS = {full:'full_product', colorcard:'color_card', color:'colorful'};

  // 用户三条规则（2026-11-17 定稿）：模板 id → 各内容类别契合度(0-100)
  //   纯请柬产品       → 请柬产品展示类（Product Spotlight / Cinematic / Decor Showcase）
  //   婚礼色系场景搭配 → 婚礼灵感 / 颜色搭配类（Wedding Look / Colour Inspiration / B&W→Color）
  //   多款合集         → Collection Showcase / Top 款 / Carousel
  // 拼贴网格(four_grid/scroll_gallery 在合集语境)只在对应大类给高分，不越界。
  var CATEGORY_FIT = {
    auto_moves:     {invitation_product:98, wedding_palette_scene:35, multi_collection:50},
    cinematic_cut:  {invitation_product:94, wedding_palette_scene:55, multi_collection:55},
    decor_show:     {invitation_product:92, wedding_palette_scene:75, multi_collection:35},
    zoom_punch:     {invitation_product:70, wedding_palette_scene:45, multi_collection:90},
    four_grid:      {invitation_product:50, wedding_palette_scene:50, multi_collection:72},
    carousel:       {invitation_product:48, wedding_palette_scene:40, multi_collection:92},
    fast_cut:       {invitation_product:45, wedding_palette_scene:35, multi_collection:70},
    three_screen:   {invitation_product:48, wedding_palette_scene:58, multi_collection:68},
    top5:           {invitation_product:45, wedding_palette_scene:35, multi_collection:96},
    multi_suite:    {invitation_product:50, wedding_palette_scene:40, multi_collection:98},
    wedding_look:   {invitation_product:40, wedding_palette_scene:98, multi_collection:45},
    scroll_gallery: {invitation_product:38, wedding_palette_scene:96, multi_collection:42},
    bw_reveal:      {invitation_product:55, wedding_palette_scene:92, multi_collection:45}
  };
  var CAT_REASON = {
    invitation_product:    'Made for close-up product showcases',
    wedding_palette_scene: 'Matches your wedding scene & colour story',
    multi_collection:      'Made to show many designs at once'
  };

  function clamp(x, lo, hi) { lo = lo==null?0:lo; hi = hi==null?100:hi; return Math.max(lo, Math.min(hi, x)); }
  function normTags(tags) { return (tags||[]).map(function(t){ return TAG_ALIAS[t]||t; }); }
  function uniq(a) { return a.filter(function(x,i){ return a.indexOf(x)===i; }); }

  // 构建 PROFILE / USAGES（对应 load_profile_from_cfg）
  var PROFILE = {}, USAGES = {};
  D.templates.forEach(function (t) {
    var ct = t.content_types || [];
    PROFILE[t.id] = {
      style: t.style,
      need: ct.slice(),
      lo: t.lo, hi: t.hi, ideal: t.ideal,
      color: ct.some(function(c){ return !!COLOR_ROLES[c]; }),
      multi: (t.hi === null || t.hi === undefined || t.hi > 1)
    };
    USAGES[t.id] = (t.purposes || []).slice();
  });

  function hardFilter(t, a) {
    if (a.decodable === false) return [false, '文件不可用'];
    var p = PROFILE[t.id];
    if (p.lo != null && a.count < p.lo) return [false, '数量不足(需≥' + p.lo + ')'];
    if (p.hi != null && a.count > p.hi) return [false, '数量过多(需≤' + p.hi + ')'];
    var need = p.need, tags = uniq(normTags(a.tags));
    if (need.length && !need.some(function(n){ return tags.indexOf(n) >= 0; }))
      return [false, '内容角色不符(需' + need.join('/') + ')'];
    if (['9:16','1:1'].indexOf(a.ratio || '9:16') < 0) return [false, '比例不支持'];
    if ((a.clarity == null ? 100 : a.clarity) < 40) return [false, '清晰度不足'];
    return [true, ''];
  }

  function score(t, a) {
    var p = PROFILE[t.id], s = {};
    // 用途(30): 匹配100 / 不匹配0 / unknown 移除
    if (a.usage === 'unknown') s.usage = null;
    else if ((USAGES[t.id]||[]).indexOf(a.usage) >= 0) s.usage = 100;
    else s.usage = 0;
    // 内容(25): 标签命中 need 比例
    var need = p.need, tags = uniq(normTags(a.tags));
    if (!need.length) s.content = 70;
    else {
      var hit = need.filter(function(n){ return tags.indexOf(n) >= 0; }).length;
      s.content = clamp(100 * hit / need.length);
    }
    // 数量与槽位(20)
    var lo = p.lo, hi = p.hi, n = a.count, ideal = p.ideal;
    if (hi == null) {
      var dist = Math.abs(n - ideal) / Math.max(ideal, 1);
      s.count = clamp(100 - dist * 25);
    } else {
      var center = (lo + hi) / 2, half = Math.max((hi - lo) / 2, 0.5);
      s.count = clamp(100 - Math.abs(n - center) / half * 40);
    }
    // 构图与裁切(15)
    var comp = a.subject_intact !== false ? 100 : 60;
    if (a.text_protected === false) comp -= 20;
    s.composition = clamp(comp);
    // 清晰度与色彩(10)
    var cl = a.clarity == null ? 90 : a.clarity;
    if (p.color) cl = cl * 0.6 + (a.palette_coordinated ? 100 : 60) * 0.4;
    s.clarity = clamp(cl);
    // 归一化: unknown 移除 usage 维度
    var eff = {}, wsum = 0, total = 0;
    Object.keys(s).forEach(function(k){ if (s[k] !== null) { eff[k] = s[k]; wsum += W[k]; } });
    Object.keys(eff).forEach(function(k){ total += W[k] * eff[k]; });
    var base = wsum ? total / wsum : 0;
    // 内容类别强规则：与客观分 4.5:5.5 融合（类别主导，数量/比例仍经硬筛兜底）
    var fit = null;
    if (a.category && CATEGORY_FIT[t.id]) {
      fit = CATEGORY_FIT[t.id][a.category];
      if (fit != null) base = base * 0.45 + fit * 0.55;
    }
    return [base, s, wsum, fit];
  }

  function grade(total) { return total >= PREFER ? 'Top pick' : (total >= BACKUP ? 'Also good' : 'Not suggested'); }

  function reason(t, a) {
    var bits = [];
    // 类别规则优先给理由（最贴合用户选图的意图）
    if (a.category && CATEGORY_FIT[t.id] && CAT_REASON[a.category] &&
        CATEGORY_FIT[t.id][a.category] >= 80) {
      bits.push(CAT_REASON[a.category]);
    }
    if (a.usage !== 'unknown' && (USAGES[t.id]||[]).indexOf(a.usage) >= 0) bits.push('Matches your purpose');
    var p = PROFILE[t.id], tags = uniq(normTags(a.tags));
    if (!bits.length && p.need.indexOf('detail') >= 0 && tags.indexOf('detail') >= 0) bits.push('Pairs full views with close-ups');
    else if (!bits.length && p.need.indexOf('scene') >= 0 && tags.indexOf('scene') >= 0) bits.push('Shows your pieces in styled scenes');
    else if (!bits.length && p.multi && (a.component_count||1) >= 2) bits.push(a.component_count + ' pieces shown one by one');
    if (!bits.length) bits.push('Showcases all ' + a.count + ' photos');
    return bits.join(' \u00b7 ');
  }

  // 完整推荐: 硬筛选 -> 打分 -> 分档 -> 多样性排序(最多3)
  function recommend(a, maxResults) {
    maxResults = maxResults || 3;
    var passed = [], scored = [];
    D.templates.forEach(function (t) {
      var hf = hardFilter(t, a);
      if (!hf[0]) { passed.push({id:t.id, total:null, why:hf[1]}); return; }
      var sc = score(t, a);
      passed.push({id:t.id, total:sc[0], why:'通过'});
      if (sc[0] >= BACKUP) scored.push({id:t.id, total:sc[0], dims:sc[1], style:PROFILE[t.id].style, fit:sc[3]});
    });
    scored.sort(function(x,y){ return (y.total - x.total) || x.id.localeCompare(y.id); });
    var picked = [];
    while (scored.length && picked.length < maxResults) {
      var best = scored[0], alt = null;
      for (var i=0;i<scored.length;i++) {
        var c = scored[i];
        if (best.total - c.total <= 5 &&
            !picked.some(function(pk){ return pk.style === c.style; })) { alt = c; break; }
      }
      var chosen = alt || best;
      picked.push(chosen);
      scored.splice(scored.indexOf(chosen), 1);
    }
    return {picked: picked, passed: passed, profile: PROFILE, usages: USAGES};
  }

  global.Recommend = {
    recommend: recommend, grade: grade, reason: reason,
    profile: PROFILE, usages: USAGES, hardFilter: hardFilter, score: score,
    categoryFit: CATEGORY_FIT
  };
})(window);
