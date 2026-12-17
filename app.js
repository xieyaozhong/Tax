(function () {
  'use strict';
  var E = window.FxEngine;
  var KEY = 'tax-fx-app-v1';
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var fT = E.fmtTwd, fF = E.fmtFx, fR = E.fmtRate, num = E.num;

  // ---------- state ----------
  function defaultSettings() {
    return { company: '', dateFmt: 'roc', prepay: 'ifric22', signs: '核准,主辦會計,覆核,製單', acc: Object.assign({}, E.DEFAULT_ACC), code: {} };
  }
  function normalize(s) {
    s = s || {};
    var st = Object.assign(defaultSettings(), s.settings || {});
    st.acc = Object.assign({}, E.DEFAULT_ACC, (s.settings || {}).acc || {});
    st.code = Object.assign({}, (s.settings || {}).code || {});
    return { records: Array.isArray(s.records) ? s.records : [], settings: st, currentId: s.currentId || null, view: s.view || 'list', sum: s.sum || {} };
  }
  function load() {
    try { var s = JSON.parse(localStorage.getItem(KEY)); if (s) return normalize(s); } catch (e) {}
    return normalize({});
  }
  var state = load();
  var saveTimer;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }, 150);
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function today() { var d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
  function yearEnd(d) { return (d || today()).slice(0, 4) + '-12-31'; }
  function monthEndAfter(d) {
    var t = new Date(d.slice(0, 7) + '-01T00:00:00Z');
    t.setUTCMonth(t.getUTCMonth() + 2); t.setUTCDate(0);
    return t.toISOString().slice(0, 10);
  }
  function fmtDate(d) {
    if (!d) return '';
    var p = d.split('-');
    if (state.settings.dateFmt === 'roc') return (Number(p[0]) - 1911) + '/' + p[1] + '/' + p[2];
    return p.join('/');
  }
  function opts() { return { acc: state.settings.acc, prepay: state.settings.prepay }; }
  function cur() { return state.records.filter(function (r) { return r.id === state.currentId; })[0]; }

  function newRecord(type) {
    var d = today();
    return {
      id: uid(), type: type, declNo: '', declDate: d, party: '', currency: 'USD', amountFx: '', declRate: '', memo: '',
      dutiablePrice: '', dutyRate: '', commodityRate: '', importDuty: '', commodityTax: '', tradeFee: '', vat: '', otherTax: '', taxPaidBy: 'bank',
      slips: [], reval: { enabled: false, reverse: true, items: [{ id: uid(), date: yearEnd(d), rate: '' }] }, createdAt: Date.now()
    };
  }
  function revalOf(r) {
    var rv = r.reval = r.reval || { enabled: false, reverse: true };
    if (!Array.isArray(rv.items) || !rv.items.length) {
      rv.items = [{ id: uid(), date: rv.date || yearEnd(r.declDate), rate: rv.rate || '' }];
      delete rv.date; delete rv.rate;
    }
    rv.items.forEach(function (it) { if (!it.id) it.id = uid(); });
    return rv;
  }
  function newSlip() { return { id: uid(), date: '', no: '', fx: '', foreignFee: '', rate: '', twd: '', fee: '', mode: 'twd' }; }

  function samples() {
    var ex = newRecord('export');
    Object.assign(ex, {
      declNo: 'AA/15/0688/1234（範例）', declDate: '2026-11-05', party: 'Pacific Trading Co.', currency: 'USD', amountFx: '10000', declRate: '32.05',
      memo: '範例：30% 預收、出貨後分兩次收款',
      slips: [
        { id: uid(), date: '2026-10-20', no: 'IR-1020', fx: '3000', foreignFee: '', rate: '31.60', twd: '', fee: '300', mode: 'twd' },
        { id: uid(), date: '2026-11-20', no: 'IR-1120', fx: '3985', foreignFee: '15', rate: '32.30', twd: '', fee: '300', mode: 'twd' },
        { id: uid(), date: '2026-12-10', no: 'IR-1210', fx: '3000', foreignFee: '', rate: '31.85', twd: '', fee: '300', mode: 'twd' }
      ]
    });
    var im = newRecord('import');
    Object.assign(im, {
      declNo: 'BE/15/0321/5678（範例）', declDate: '2026-11-12', party: 'Kyoto Seiki', currency: 'JPY', amountFx: '2000000', declRate: '0.2105',
      memo: '範例：分兩次付款，年底評價後次年付清',
      dutiablePrice: '430000', dutyRate: '5', commodityRate: '0', importDuty: '21500', commodityTax: '', tradeFee: '172', vat: '22575', otherTax: '', taxPaidBy: 'bank',
      slips: [
        { id: uid(), date: '2026-12-05', no: 'OR-1205', fx: '1200000', foreignFee: '', rate: '0.2088', twd: '', fee: '500', mode: 'twd' },
        { id: uid(), date: '2027-01-15', no: 'OR-0115', fx: '800000', foreignFee: '', rate: '0.2071', twd: '', fee: '500', mode: 'twd' }
      ],
      reval: { enabled: true, reverse: true, items: [{ id: uid(), date: '2026-12-31', rate: '0.2050' }] }
    });
    return [ex, im];
  }

  // ---------- helpers ----------
  function toast(msg) {
    var t = $('#toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove('on'); }, 2200);
  }
  function codeFor(accName) {
    var A = state.settings.acc, C = state.settings.code, best = '', bestLen = 0;
    Object.keys(A).forEach(function (k) {
      var n = A[k];
      if (!n || !C[k]) return;
      if ((accName === n || accName.indexOf(n + '—') === 0 || accName.indexOf(n + '（') === 0) && n.length > bestLen) { best = C[k]; bestLen = n.length; }
    });
    return best;
  }
  function hasCodes() { var C = state.settings.code; return Object.keys(C).some(function (k) { return C[k]; }); }
  function download(name, text, type) {
    var blob = new Blob([text], { type: type });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function csvCell(v) { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  function safeName(s) { return String(s || '').replace(/[^\w\u4e00-\u9fff\-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') || 'record'; }
  function printView(view) {
    document.body.classList.remove('p-edit', 'p-summary', 'p-guide');
    document.body.classList.add('p-' + view);
    window.print();
  }
  window.addEventListener('afterprint', function () { document.body.classList.remove('p-edit', 'p-summary', 'p-guide'); });

  // ---------- tabs ----------
  function setView(v) {
    state.view = v; save();
    $$('#tabs button').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === v); });
    $$('section[data-view]').forEach(function (s) { s.classList.toggle('on', s.dataset.view === v); });
    ({ list: renderList, edit: renderEdit, summary: renderSummary, guide: renderGuide, settings: renderSettings })[v]();
    window.scrollTo(0, 0);
  }
  $('#tabs').addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) setView(b.dataset.tab); });

  // ---------- list ----------
  function renderList() {
    var el = $('#v-list');
    var recs = state.records.slice().sort(function (a, b) { return (b.declDate || '').localeCompare(a.declDate || '') || b.createdAt - a.createdAt; });
    var h = '<div class="row" style="margin-bottom:14px">' +
      '<button class="btn primary" data-act="new-export">＋ 出口報單</button>' +
      '<button class="btn primary" data-act="new-import">＋ 進口報單</button>' +
      '<span class="spacer"></span>' +
      '<button class="btn sm" data-act="sample">載入範例</button>' +
      '<button class="btn sm" data-act="backup">匯出備份</button>' +
      '<button class="btn sm" data-act="restore">匯入備份</button></div>';
    if (!recs.length) {
      h += '<div class="empty"><b>還沒有報單</b>新增一張出口或進口報單，再把銀行水單一筆筆加進去，<br>就會產生傳票、兌換利益／損失與明細計算表。<br><br>' +
        '<button class="btn accent" data-act="sample">先看範例（出口＋進口各一張）</button></div>';
    } else {
      recs.forEach(function (r) {
        var o = E.compute(r, opts()), s = o.status, c = s.cur;
        var isEx = r.type !== 'import';
        var bal = s.declReady ? (Math.abs(s.outstandingFx) > 1e-9 ? (isEx ? '應收 ' : '應付 ') + c + ' ' + fF(s.outstandingFx, c) : '已結清') : '尚未報關';
        var g = s.realizedGain, l = s.realizedLoss;
        h += '<div class="rec" data-open="' + r.id + '"><div class="main">' +
          '<div class="t"><span class="tag ' + (isEx ? 'ex' : 'im') + '">' + (isEx ? '出口' : '進口') + '</span>' + esc(r.declNo || '（未填報單號碼）') + '</div>' +
          '<div class="sub">' + esc(fmtDate(r.declDate)) + '・' + esc(r.party || '未填對象') + '・' + esc(c) + ' ' + (num(r.amountFx) ? fF(num(r.amountFx), c) : '—') + '・水單 ' + (r.slips || []).length + ' 筆</div></div>' +
          '<div class="amt"><div>' + esc(bal) + '</div><div>' + (g ? '<span class="g">利益 ' + fT(g) + '</span> ' : '') + (l ? '<span class="l">損失 ' + fT(l) + '</span>' : '') + (!g && !l ? '<span style="color:var(--muted)">—</span>' : '') + '</div></div></div>';
      });
    }
    el.innerHTML = h;
  }
  $('#v-list').addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]');
    if (b) {
      var a = b.dataset.act;
      if (a === 'new-export' || a === 'new-import') {
        var r = newRecord(a === 'new-export' ? 'export' : 'import');
        r.slips.push(newSlip());
        state.records.push(r); state.currentId = r.id; save(); setView('edit');
      } else if (a === 'sample') {
        var sm = samples(); state.records = state.records.concat(sm); state.currentId = sm[0].id; save();
        toast('已載入兩張範例報單'); setView('edit');
      } else if (a === 'backup') {
        download('報單水單入帳備份-' + today() + '.json', JSON.stringify({ app: 'tax-fx', version: 1, records: state.records, settings: state.settings }, null, 2), 'application/json');
      } else if (a === 'restore') {
        $('#importFile').click();
      }
      return;
    }
    var c = e.target.closest('[data-open]');
    if (c) { state.currentId = c.dataset.open; save(); setView('edit'); }
  });
  $('#importFile').addEventListener('change', function () {
    var f = this.files[0]; if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      try {
        var d = JSON.parse(rd.result);
        if (!d || !Array.isArray(d.records)) throw new Error('格式不符');
        var ids = {}; state.records.forEach(function (r) { ids[r.id] = 1; });
        var add = d.records.filter(function (r) { return r && r.id && !ids[r.id]; });
        state.records = state.records.concat(add);
        if (d.settings && confirm('一併套用備份裡的設定（公司名稱、科目）？')) state.settings = normalize({ settings: d.settings }).settings;
        save(); toast('已匯入 ' + add.length + ' 張報單'); renderList();
      } catch (err) { alert('無法讀取這個備份檔：' + err.message); }
    };
    rd.readAsText(f); this.value = '';
  });

  // ---------- edit ----------
  function inp(k, val, o) {
    o = o || {};
    return '<label class="f' + (o.full ? ' full' : '') + '"><span>' + o.label + '</span><input data-k="' + k + '" value="' + esc(val) + '"' +
      (o.type ? ' type="' + o.type + '"' : '') + (o.dec ? ' inputmode="decimal" autocomplete="off"' : '') + (o.ph ? ' placeholder="' + esc(o.ph) + '"' : '') +
      (o.list ? ' list="' + o.list + '" autocapitalize="characters"' : '') + '></label>';
  }
  function sel(k, val, label, options, full) {
    return '<label class="f' + (full ? ' full' : '') + '"><span>' + label + '</span><select data-k="' + k + '">' +
      options.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === val ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>';
  }

  function renderEdit() {
    var el = $('#v-edit'), r = cur();
    if (!r) {
      el.innerHTML = '<div class="empty"><b>請先選一張報單</b>到「報單清單」新增或點選一張報單。<br><br><button class="btn accent" onclick="document.querySelector(\'[data-tab=list]\').click()">前往報單清單</button></div>';
      return;
    }
    var isEx = r.type !== 'import';
    var h = '<div class="edit-wrap"><div class="edit-form">';
    h += '<div class="card"><div class="row" style="margin-bottom:12px"><div class="seg" data-seg="type">' +
      '<button data-v="export" class="' + (isEx ? 'on' : '') + '">出口報單</button><button data-v="import" class="' + (!isEx ? 'on' : '') + '">進口報單</button></div>' +
      '<span class="spacer"></span><button class="btn sm ghost" data-act="dup">複製</button><button class="btn sm ghost danger" data-act="del">刪除</button></div>' +
      '<h2>' + (isEx ? '出口報單' : '進口報單') + ' <small>依報單填寫</small></h2><div class="grid">' +
      inp('declNo', r.declNo, { label: '報單號碼' }) +
      inp('declDate', r.declDate, { label: '報關日期 <em>(放行日)</em>', type: 'date' }) +
      inp('party', r.party, { label: isEx ? '國外客戶' : '國外供應商', full: true }) +
      inp('currency', r.currency, { label: '幣別', list: 'curList', ph: 'USD' }) +
      inp('amountFx', r.amountFx, { label: isEx ? '外銷金額 <em>(外幣)</em>' : '應付貨款 <em>(外幣)</em>', dec: true, ph: '10000' }) +
      inp('declRate', r.declRate, { label: '入帳匯率 <em>(報單匯率)</em>', dec: true, ph: '32.05' }) +
      '<div class="f"><span>入帳台幣 <em>(外幣×匯率)</em></span><div id="declTwd" style="padding:9px 0;font-weight:700;font-variant-numeric:tabular-nums">—</div></div>' +
      inp('memo', r.memo, { label: '備註', full: true }) +
      '</div><p class="hint">出口報單、進口報單上都有海關的「報關匯率」（每旬公告）。也可改用交易日的銀行即期匯率，但選定後要一致。</p></div>';

    if (!isEx) {
      h += '<div class="card"><h2>進口稅費 <small>依進口報單／稅費繳納證</small></h2><div class="grid">' +
        inp('dutiablePrice', r.dutiablePrice, { label: '完稅價格 <em>(台幣，CIF)</em>', dec: true }) +
        '<div class="f"><span>&nbsp;</span><button class="btn" data-act="estimate" type="button">依稅率試算</button></div>' +
        inp('dutyRate', r.dutyRate, { label: '關稅稅率 <em>(%)</em>', dec: true, ph: '0' }) +
        inp('commodityRate', r.commodityRate, { label: '貨物稅率 <em>(%)</em>', dec: true, ph: '0' }) +
        inp('importDuty', r.importDuty, { label: '進口稅（關稅）', dec: true }) +
        inp('commodityTax', r.commodityTax, { label: '貨物稅', dec: true }) +
        inp('tradeFee', r.tradeFee, { label: '推廣貿易服務費', dec: true }) +
        inp('vat', r.vat, { label: '營業稅 <em>(海關代徵)</em>', dec: true }) +
        inp('otherTax', r.otherTax, { label: '其他稅費 <em>(列入成本)</em>', dec: true }) +
        sel('taxPaidBy', r.taxPaidBy, '繳納方式', [['bank', '公司直接繳納'], ['broker', '報關行代墊']]) +
        '</div><p class="hint">試算：推貿費＝完稅價格×0.04%；營業稅＝(完稅價格＋進口稅＋貨物稅)×5%。金額請以進口報單為準。關稅、推貿費、貨物稅列入進貨成本，營業稅列進項稅額。</p></div>';
    }

    h += '<div class="card"><h2>水單 <small>' + (isEx ? '收款（買匯水單）' : '付款（賣匯水單）') + '，可分批</small></h2><div id="slips">';
    (r.slips || []).forEach(function (s, i) { h += slipHtml(r, s, i); });
    h += '</div><button class="btn" data-act="add-slip" type="button">＋ 新增水單</button>' +
      '<p class="hint">水單日期早於報關日，會自動當作' + (isEx ? '預收貨款' : '預付貨款') + '。「水單台幣金額」留白就自動用 外幣×匯率；跟水單差一兩元時，直接填水單上的金額。</p></div>';

    var rv = revalOf(r);
    h += '<div class="card"><h2>期末外幣評價 <small>月底／年底還沒結清時</small></h2>' +
      '<label class="row" style="gap:8px;font-size:14px"><input type="checkbox" data-k="reval:enabled"' + (rv.enabled ? ' checked' : '') + '> 產生期末評價分錄（未實現兌換損益）</label>';
    if (rv.enabled) {
      rv.items.forEach(function (it, i) {
        h += '<div class="grid" style="margin-top:10px;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;align-items:end">' +
          inp('rv:' + it.id + ':date', it.date, { label: '評價日' + (rv.items.length > 1 ? ' ' + (i + 1) : ''), type: 'date' }) +
          inp('rv:' + it.id + ':rate', it.rate, { label: '期末匯率', dec: true }) +
          '<button class="btn sm ghost danger" data-act="del-rv" data-id="' + it.id + '" type="button"' + (rv.items.length < 2 ? ' disabled style="opacity:.35"' : '') + '>刪除</button></div>';
      });
      h += '<div class="row" style="margin-top:10px"><button class="btn sm" data-act="add-rv" type="button">＋ 新增評價日</button><span class="spacer"></span>' +
        '<label class="row" style="gap:8px;font-size:14px"><input type="checkbox" data-k="reval:reverse"' + (rv.reverse !== false ? ' checked' : '') + '> 次日自動迴轉</label></div>';
    }
    h += '<p class="hint">只評價還沒收付的外幣' + (isEx ? '應收' : '應付') + '帳款，預收、預付貨款不評價。每月月底評價就新增多個評價日。建議勾選迴轉，已實現兌換損益就會以原入帳匯率計算，報稅較單純；不迴轉時，評價後金額成為新的帳面金額。未實現兌換損益在財報上要認列，但申報營所稅時不能列報，要在帳外調整。</p></div>';
    h += '</div><div class="edit-out" id="out"></div></div>' +
      '<datalist id="curList"><option>USD</option><option>EUR</option><option>JPY</option><option>CNY</option><option>HKD</option><option>GBP</option><option>AUD</option><option>SGD</option><option>KRW</option><option>THB</option><option>VND</option><option>CAD</option><option>CHF</option><option>NZD</option><option>MYR</option></datalist>';
    el.innerHTML = h;
    renderOut();
  }

  function slipHtml(r, s, i) {
    var isEx = r.type !== 'import', fx = s.mode === 'fxdep';
    var rateLabel = isEx ? (fx ? '入帳匯率 <em>(當日即期)</em>' : '結匯匯率 <em>(銀行買入)</em>') : (fx ? '外存帳面匯率 <em>(先進先出／平均)</em>' : '結匯匯率 <em>(銀行賣出)</em>');
    var p = 'slip:' + s.id + ':';
    var h = '<div class="slip" data-slip="' + s.id + '"><div class="slip-head"><b>水單 ' + (i + 1) + '</b><span class="tag" data-badge="' + s.id + '"></span>' +
      '<span class="spacer"></span><button class="btn sm ghost danger" data-act="del-slip" data-id="' + s.id + '" type="button">刪除</button></div><div class="grid">' +
      inp(p + 'date', s.date, { label: '日期', type: 'date' }) +
      inp(p + 'no', s.no, { label: '水單號碼' }) +
      inp(p + 'fx', s.fx, { label: isEx ? '匯入外幣 <em>(實收)</em>' : '匯出外幣', dec: true });
    if (isEx) h += inp(p + 'foreignFee', s.foreignFee, { label: '國外費用 <em>(被扣的外幣)</em>', dec: true, ph: '0' });
    else h += sel(p + 'mode', s.mode, '付款方式', [['twd', '台幣結購'], ['fxdep', '外匯存款支付']]);
    h += inp(p + 'rate', s.rate, { label: rateLabel, dec: true }) +
      inp(p + 'twd', s.twd, { label: '水單台幣金額 <em>(留白自動算)</em>', dec: true }) +
      inp(p + 'fee', s.fee, { label: '手續費＋郵電費 <em>(台幣)</em>', dec: true, ph: '0' });
    if (isEx) h += sel(p + 'mode', s.mode, '入帳方式', [['twd', '結售為台幣'], ['fxdep', '存入外匯存款']]);
    return h + '</div></div>';
  }

  var outTimer;
  function renderOutSoon() { clearTimeout(outTimer); outTimer = setTimeout(renderOut, 120); }

  function voucherHtml(v, r, codes) {
    var signs = (state.settings.signs || '').split(/[,，、]/).map(function (s) { return s.trim(); }).filter(Boolean);
    var ref = (r.declNo ? r.declNo.replace(/（範例）/, '') : '未編號') + '-' + v.seq;
    var h = '<article class="voucher"><div class="v-top"><div class="co">' + esc(state.settings.company) + '</div><h3>轉帳傳票</h3><div class="no">傳票號碼＿＿＿＿</div></div>' +
      '<div class="v-meta"><span>日期 <b>' + esc(fmtDate(v.date) || '（未填）') + '</b></span><span>事由 <b>' + esc(v.title) + '</b></span><span>參考 ' + esc(ref) + '</span></div>' +
      '<table class="vt"><colgroup>' + (codes ? '<col class="c-code">' : '') + '<col class="c-acc"><col><col class="c-amt"><col class="c-amt"></colgroup>' +
      '<thead><tr>' + (codes ? '<th>代號</th>' : '') + '<th>會計科目</th><th>摘要</th><th class="num">借方</th><th class="num">貸方</th></tr></thead><tbody>';
    v.lines.forEach(function (l) {
      h += '<tr>' + (codes ? '<td>' + esc(codeFor(l.acc)) + '</td>' : '') + '<td class="acc' + (l.cr ? ' cr' : '') + '">' + esc(l.acc) + '</td><td class="memo">' + esc(l.memo) + '</td>' +
        '<td class="num">' + (l.dr ? fT(l.dr) : '') + '</td><td class="num">' + (l.cr ? fT(l.cr) : '') + '</td></tr>';
    });
    h += '</tbody><tfoot><tr>' + (codes ? '<td></td>' : '') + '<td colspan="2">合計' + (v.balanced ? '' : ' <span class="bad">借貸不平衡</span>') + '</td><td class="num">' + fT(v.totalDr) + '</td><td class="num">' + fT(v.totalCr) + '</td></tr></tfoot></table>' +
      '<div class="v-foot"><span>' + esc(v.refs) + '</span><span>' + (v.attach ? '附件：' + esc(v.attach) : '') + '</span></div>';
    if (signs.length) h += '<div class="signs">' + signs.map(function (s) { return '<div>' + esc(s) + '</div>'; }).join('') + '</div>';
    return h + '</article>';
  }

  function sg(n) { return n < 0 ? '−' + fT(-n) : fT(n); }
  function detailTable(rows, withRecord) {
    var h = '<div class="tbl-wrap"><table class="dt"><thead><tr><th>日期</th>' + (withRecord ? '<th>類別</th><th>報單號碼</th><th>對象</th>' : '') +
      '<th>水單</th><th>說明</th><th class="num">外幣金額</th><th class="num">入帳匯率</th><th class="num">帳面台幣</th><th class="num">結匯／評價匯率</th><th class="num">結匯／評價台幣</th><th class="num">兌換利益</th><th class="num">兌換損失</th></tr></thead><tbody>';
    var cols = withRecord ? 13 : 10;
    var groups = [['real', '已實現'], ['unreal', '未實現（期末評價）'], ['pre', '預收／預付（不產生兌換損益）']];
    var totals = {};
    groups.forEach(function (g) {
      var rs = rows.filter(function (x) { return x.kind === g[0]; });
      if (!rs.length) return;
      var tg = 0, tl = 0;
      h += '<tr class="sub"><td colspan="' + cols + '">' + g[1] + '</td></tr>';
      rs.forEach(function (x) {
        tg += x.gain; tl += x.loss;
        h += '<tr class="' + (x.kind === 'unreal' ? 'u' : '') + '"><td>' + esc(fmtDate(x.date)) + '</td>' +
          (withRecord ? '<td>' + (x.type === 'import' ? '進口' : '出口') + '</td><td>' + esc(x.declNo) + '</td><td>' + esc(x.party) + '</td>' : '') +
          '<td>' + esc(x.slipNo || '') + '</td><td>' + esc(x.memo) + '</td><td class="num">' + esc(x.cur) + ' ' + fF(x.fx, x.cur) + '</td>' +
          '<td class="num">' + (x.bookRate ? fR(x.bookRate) : '<span class="muted">—</span>') + '</td><td class="num">' + (x.book != null ? fT(x.book) : '<span class="muted">—</span>') + '</td>' +
          '<td class="num">' + (x.rate ? fR(Math.round(x.rate * 1e6) / 1e6) : '') + '</td><td class="num">' + fT(x.actual) + '</td>' +
          '<td class="num g">' + (x.gain ? sg(x.gain) : '') + '</td><td class="num l">' + (x.loss ? sg(x.loss) : '') + '</td></tr>';
      });
      if (g[0] !== 'pre') h += '<tr class="sub"><td colspan="' + (cols - 2) + '">' + g[1] + '合計（淨額 ' + (tg - tl >= 0 ? '利益 ' : '損失 ') + fT(Math.abs(tg - tl)) + '）</td><td class="num g">' + sg(tg) + '</td><td class="num l">' + sg(tl) + '</td></tr>';
      totals[g[0]] = [tg, tl];
    });
    if (!rows.length) h += '<tr><td colspan="' + cols + '" class="muted" style="text-align:center;padding:16px">還沒有收付款資料</td></tr>';
    return { html: h + '</tbody></table></div>', totals: totals };
  }

  function renderOut() {
    var r = cur(), el = $('#out');
    if (!r || !el) return;
    var o = E.compute(r, opts()), s = o.status, c = s.cur, isEx = r.type !== 'import';
    var F = num(r.amountFx), R = num(r.declRate);
    var dt = $('#declTwd'); if (dt) dt.textContent = F && R ? 'NT$ ' + fT(E.r0(F * R)) : '—';
    // badges & placeholders
    (r.slips || []).forEach(function (sl) {
      var b = $('[data-badge="' + sl.id + '"]'), info = o.slipInfo[sl.id];
      if (b) {
        if (!info) { b.className = 'tag'; b.textContent = '未完成'; }
        else if (info.gain) { b.className = 'tag gain'; b.textContent = info.kind + '・兌換利益 ' + fT(info.gain); }
        else if (info.loss) { b.className = 'tag loss'; b.textContent = info.kind + '・兌換損失 ' + fT(info.loss); }
        else { b.className = 'tag' + (info.kind === '預收' || info.kind === '預付' ? ' pre' : ''); b.textContent = info.kind + (info.kind === '收款' || info.kind === '付款' ? '・無匯差' : ''); }
      }
      var ti = $('[data-k="slip:' + sl.id + ':twd"]');
      if (ti) { var a = E.r0(num(sl.fx) * num(sl.rate)); ti.placeholder = a ? fT(a) : ''; }
    });

    var codes = hasCodes();
    var h = '<div class="out-head no-print"><h2>產出表單</h2><span class="spacer"></span>' +
      '<button class="btn sm accent" data-act="print">列印／存成 PDF</button><button class="btn sm" data-act="csv">匯出 CSV</button></div>';
    h += '<div class="print-only"><h2 class="sheet-title">' + esc(state.settings.company || '') + ' ' + (isEx ? '出口' : '進口') + '報單入帳表</h2><p class="sheet-sub">報單 ' + esc(r.declNo) + '・' + esc(r.party) + '・' + esc(fmtDate(r.declDate)) + '</p></div>';
    h += '<div class="stats">' +
      '<div class="stat"><div class="k">' + (isEx ? '外銷收入' : '進貨（不含稅費）') + '</div><div class="v">' + (s.base != null ? fT(s.base) : (F && R ? fT(E.r0(F * R)) : '—')) + '</div><div class="s">' + esc(c) + ' ' + (F ? fF(F, c) : '—') + ' @' + (R ? fR(R) : '—') + '</div></div>' +
      '<div class="stat"><div class="k">' + (isEx ? '應收' : '應付') + '帳款餘額</div><div class="v">' + (s.declReady ? fT(s.outstandingTwd) : '—') + '</div><div class="s">' + esc(c) + ' ' + fF(s.outstandingFx, c) + (s.prepaidFx && !s.declReady ? '' : '') + '</div></div>' +
      '<div class="stat gain"><div class="k">已實現兌換利益</div><div class="v">' + fT(s.realizedGain) + '</div></div>' +
      '<div class="stat loss"><div class="k">已實現兌換損失</div><div class="v">' + fT(s.realizedLoss) + '</div></div>' +
      (s.lastReval && (s.lastReval.gain || s.lastReval.loss) ? '<div class="stat"><div class="k">期末評價 ' + esc(fmtDate(s.lastReval.date)) + '</div><div class="v">' + (s.lastReval.gain ? '<span style="color:var(--gain)">利益 ' + fT(s.lastReval.gain) + '</span>' : '<span style="color:var(--loss)">損失 ' + fT(s.lastReval.loss) + '</span>') + '</div><div class="s">未實現，報稅時帳外調整</div></div>' : '') +
      '</div>';
    if (o.warnings.length) h += '<div class="warns no-print"><b>請確認</b><ul>' + o.warnings.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul></div>';
    h += '<h3 class="sheet-title">會計傳票</h3><p class="sheet-sub">共 ' + o.vouchers.length + ' 張・依日期排列</p>';
    var vs = o.vouchers.slice().sort(function (a, b) { return (a.date || '9999').localeCompare(b.date || '9999') || a.seq - b.seq; });
    if (!vs.length) h += '<div class="empty" style="margin-bottom:14px">填好報單日期、外幣金額與匯率，就會產生傳票。</div>';
    vs.forEach(function (v) { h += voucherHtml(v, r, codes); });
    var d = detailTable(o.rows, false);
    h += '<div class="page-break"></div><h3 class="sheet-title">兌換損益明細計算表</h3><p class="sheet-sub">' + esc(state.settings.company || '') + ' ' + esc(r.declNo) + '・' + esc(r.party) + '・幣別 ' + esc(c) + '</p>' + d.html;
    h += '<p class="hint">兌換損益＝外幣金額 ×（結匯匯率 − 入帳匯率）。國外銀行扣的費用以同一匯率換算後列手續費。依查核準則第29、98條，國外進銷貨的入帳匯率與結匯匯率差額列當年度兌換損益，不調整外銷收入或進貨成本。</p>';
    el.innerHTML = h;
  }

  function editHandler(e) {
    var t = e.target, k = t.dataset && t.dataset.k, r = cur();
    if (!k || !r) return;
    var val = t.type === 'checkbox' ? t.checked : t.value;
    var structural = false;
    if (k.indexOf('slip:') === 0) {
      var p = k.split(':'), s = r.slips.filter(function (x) { return x.id === p[1]; })[0];
      if (!s) return;
      s[p[2]] = val;
      if (p[2] === 'mode') structural = true;
    } else if (k.indexOf('reval:') === 0) {
      var rvv = revalOf(r);
      rvv[k.split(':')[1]] = val;
      if (k === 'reval:enabled') structural = true;
    } else if (k.indexOf('rv:') === 0) {
      var q = k.split(':'), it = revalOf(r).items.filter(function (x) { return x.id === q[1]; })[0];
      if (!it) return;
      it[q[2]] = val;
    } else {
      r[k] = val;
    }
    save();
    if (structural) { if (e.type === 'change') renderEdit(); }
    else renderOutSoon();
  }
  $('#v-edit').addEventListener('input', editHandler);
  $('#v-edit').addEventListener('change', editHandler);
  $('#v-edit').addEventListener('click', function (e) {
    var b = e.target.closest('[data-act], .seg button');
    var r = cur();
    if (!b || !r) return;
    if (b.parentNode.dataset && b.parentNode.dataset.seg === 'type') {
      if (r.type !== b.dataset.v) { r.type = b.dataset.v; save(); renderEdit(); }
      return;
    }
    var a = b.dataset.act;
    if (a === 'add-slip') {
      var s = newSlip(); var last = r.slips[r.slips.length - 1];
      if (last) s.mode = last.mode;
      r.slips.push(s); save(); renderEdit();
      var f = $('[data-k="slip:' + s.id + ':date"]'); if (f) f.scrollIntoView({ block: 'center' });
    } else if (a === 'add-rv') {
      var rvi = revalOf(r), lastIt = rvi.items[rvi.items.length - 1];
      var nd = lastIt && lastIt.date ? monthEndAfter(lastIt.date) : yearEnd(r.declDate);
      rvi.items.push({ id: uid(), date: nd, rate: '' }); save(); renderEdit();
    } else if (a === 'del-rv') {
      var rvd = revalOf(r); rvd.items = rvd.items.filter(function (x) { return x.id !== b.dataset.id; }); save(); renderEdit();
    } else if (a === 'del-slip') {
      r.slips = r.slips.filter(function (x) { return x.id !== b.dataset.id; }); save(); renderEdit();
    } else if (a === 'estimate') {
      if (!num(r.dutiablePrice)) {
        var F = num(r.amountFx), R = num(r.declRate);
        if (F && R) { r.dutiablePrice = String(E.r0(F * R)); toast('完稅價格先用 外幣×匯率 帶入，若有運費保費請自行修改'); }
        else { toast('請先填完稅價格'); return; }
      }
      var est = E.estimateImportTax(r.dutiablePrice, r.dutyRate, r.commodityRate);
      r.importDuty = String(est.importDuty); r.commodityTax = est.commodityTax ? String(est.commodityTax) : '';
      r.tradeFee = String(est.tradeFee); r.vat = String(est.vat);
      save(); renderEdit(); toast('已試算，請與報單金額核對');
    } else if (a === 'dup') {
      var c = JSON.parse(JSON.stringify(r)); c.id = uid(); c.createdAt = Date.now(); c.declNo = (c.declNo || '') + '（複本）';
      c.slips.forEach(function (s) { s.id = uid(); });
      if (c.reval && Array.isArray(c.reval.items)) c.reval.items.forEach(function (it) { it.id = uid(); });
      state.records.push(c); state.currentId = c.id; save(); renderEdit(); toast('已複製一份');
    } else if (a === 'del') {
      if (!confirm('確定刪除這張報單與它的水單？')) return;
      state.records = state.records.filter(function (x) { return x.id !== r.id; }); state.currentId = null; save(); setView('list');
    } else if (a === 'print') {
      printView('edit');
    } else if (a === 'csv') {
      exportVoucherCsv([r], (r.declNo || r.type) + '-傳票.csv');
    }
  });

  function exportVoucherCsv(recs, name) {
    var lines = [['傳票日期', '報單號碼', '事由', '科目代號', '會計科目', '摘要', '借方金額', '貸方金額', '附件／參考'].join(',')];
    recs.forEach(function (r) {
      var o = E.compute(r, opts());
      o.vouchers.slice().sort(function (a, b) { return (a.date || '').localeCompare(b.date || '') || a.seq - b.seq; }).forEach(function (v) {
        v.lines.forEach(function (l) {
          lines.push([fmtDate(v.date), r.declNo, v.title, codeFor(l.acc), l.acc, l.memo, l.dr || '', l.cr || '', v.refs].map(csvCell).join(','));
        });
      });
    });
    download(safeName(name.replace(/\.csv$/, '')) + '.csv', '\ufeff' + lines.join('\r\n'), 'text/csv;charset=utf-8');
  }

  // ---------- summary ----------
  function renderSummary() {
    var el = $('#v-summary');
    var all = [], outs = [];
    state.records.forEach(function (r) {
      var o = E.compute(r, opts());
      all = all.concat(o.rows);
      if (o.status.declReady && Math.abs(o.status.outstandingFx) > 1e-9) outs.push({ r: r, s: o.status });
    });
    var years = {}; all.forEach(function (x) { if (x.date) years[x.date.slice(0, 4)] = 1; });
    years[today().slice(0, 4)] = 1;
    var ys = Object.keys(years).sort().reverse();
    var f = state.sum = state.sum || {};
    if (!f.year || !years[f.year]) f.year = today().slice(0, 4);
    f.month = f.month || ''; f.type = f.type || '';
    var rows = all.filter(function (x) {
      return x.date && x.date.slice(0, 4) === f.year && (!f.month || x.date.slice(5, 7) === f.month) && (!f.type || x.type === f.type) && x.kind !== 'pre';
    }).sort(function (a, b) { return a.date.localeCompare(b.date); });
    var yLabel = function (y) { return state.settings.dateFmt === 'roc' ? '民國 ' + (y - 1911) + ' 年' : y + ' 年'; };
    var h = '<div class="card no-print"><div class="grid" style="grid-template-columns:repeat(3,minmax(0,1fr))">' +
      '<label class="f"><span>年度</span><select data-f="year">' + ys.map(function (y) { return '<option value="' + y + '"' + (y === f.year ? ' selected' : '') + '>' + (state.settings.dateFmt === 'roc' ? (y - 1911) + ' 年' : y + ' 年') + '</option>'; }).join('') + '</select></label>' +
      '<label class="f"><span>月份</span><select data-f="month"><option value="">全年</option>' + [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(function (m) { var v = (m < 10 ? '0' : '') + m; return '<option value="' + v + '"' + (v === f.month ? ' selected' : '') + '>' + m + ' 月</option>'; }).join('') + '</select></label>' +
      '<label class="f"><span>類別</span><select data-f="type"><option value="">全部</option><option value="export"' + (f.type === 'export' ? ' selected' : '') + '>出口</option><option value="import"' + (f.type === 'import' ? ' selected' : '') + '>進口</option></select></label>' +
      '</div><div class="row" style="margin-top:12px"><button class="btn sm accent" data-act="print">列印／存成 PDF</button><button class="btn sm" data-act="csv">匯出明細 CSV</button><button class="btn sm" data-act="csv-v">匯出全部傳票 CSV</button></div></div>';
    var d = detailTable(rows, true);
    var tr = d.totals.real || [0, 0], tu = d.totals.unreal || [0, 0];
    var period = yLabel(Number(f.year)) + (f.month ? ' ' + Number(f.month) + ' 月' : '全年');
    h += '<h3 class="sheet-title">' + esc(state.settings.company || '') + ' 兌換損益明細計算表</h3><p class="sheet-sub">' + period + (f.type ? '・' + (f.type === 'export' ? '出口' : '進口') : '') + '</p>';
    h += '<div class="stats">' +
      '<div class="stat gain"><div class="k">已實現兌換利益</div><div class="v">' + fT(tr[0]) + '</div></div>' +
      '<div class="stat loss"><div class="k">已實現兌換損失</div><div class="v">' + fT(tr[1]) + '</div></div>' +
      '<div class="stat"><div class="k">已實現淨額</div><div class="v" style="color:' + (tr[0] - tr[1] >= 0 ? 'var(--gain)' : 'var(--loss)') + '">' + (tr[0] - tr[1] < 0 ? '−' : '') + fT(Math.abs(tr[0] - tr[1])) + '</div></div>' +
      '<div class="stat"><div class="k">未實現淨額（評價）</div><div class="v" style="color:' + (tu[0] - tu[1] >= 0 ? 'var(--gain)' : 'var(--loss)') + '">' + (tu[0] - tu[1] < 0 ? '−' : '') + fT(Math.abs(tu[0] - tu[1])) + '</div><div class="s">申報時帳外調整</div></div></div>';
    h += d.html;
    if (tu[0] || tu[1]) {
      var nu = tu[0] - tu[1];
      h += '<p class="hint">本期帳上未實現兌換損益淨額為' + (nu >= 0 ? '利益 ' : '損失 ') + fT(Math.abs(nu)) + ' 元（已含迴轉分錄）。申報營所稅時要反向調整：未實現利益減除、未實現損失加回。依據是查核準則第29、98條第1款，僅因匯率調整產生的帳面差額不列損益。</p>';
    }
    h += '<h3 class="sheet-title" style="margin-top:22px">外幣應收／應付帳款餘額</h3><p class="sheet-sub">所有報單目前的未結清金額（依入帳匯率）</p>';
    h += '<div class="tbl-wrap"><table class="dt" style="min-width:560px"><thead><tr><th>類別</th><th>報單號碼</th><th>對象</th><th>報關日</th><th class="num">外幣餘額</th><th class="num">入帳匯率</th><th class="num">帳面台幣</th></tr></thead><tbody>';
    if (!outs.length) h += '<tr><td colspan="7" class="muted" style="text-align:center;padding:14px">全部都已結清</td></tr>';
    outs.forEach(function (x) {
      h += '<tr><td>' + (x.r.type === 'import' ? '進口（應付）' : '出口（應收）') + '</td><td>' + esc(x.r.declNo) + '</td><td>' + esc(x.r.party) + '</td><td>' + esc(fmtDate(x.r.declDate)) + '</td>' +
        '<td class="num">' + esc(x.s.cur) + ' ' + fF(x.s.outstandingFx, x.s.cur) + '</td><td class="num">' + fR(num(x.r.declRate)) + '</td><td class="num">' + fT(x.s.outstandingTwd) + '</td></tr>';
    });
    h += '</tbody></table></div>';
    el.innerHTML = h;
    el._rows = rows;
  }
  $('#v-summary').addEventListener('change', function (e) {
    var k = e.target.dataset.f; if (!k) return;
    state.sum[k] = e.target.value; save(); renderSummary();
  });
  $('#v-summary').addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]'); if (!b) return;
    if (b.dataset.act === 'print') printView('summary');
    else if (b.dataset.act === 'csv') {
      var rows = $('#v-summary')._rows || [];
      var lines = [['日期', '類別', '報單號碼', '對象', '水單', '說明', '幣別', '外幣金額', '入帳匯率', '帳面台幣', '結匯/評價匯率', '結匯/評價台幣', '兌換利益', '兌換損失', '已實現/未實現'].join(',')];
      rows.forEach(function (x) {
        lines.push([fmtDate(x.date), x.type === 'import' ? '進口' : '出口', x.declNo, x.party, x.slipNo, x.memo, x.cur, x.fx, x.bookRate || '', x.book == null ? '' : x.book, x.rate ? Math.round(x.rate * 1e6) / 1e6 : '', x.actual, x.gain || '', x.loss || '', x.kind === 'unreal' ? '未實現' : '已實現'].map(csvCell).join(','));
      });
      download('兌換損益明細-' + state.sum.year + (state.sum.month ? '-' + state.sum.month : '') + '.csv', '\ufeff' + lines.join('\r\n'), 'text/csv;charset=utf-8');
    } else if (b.dataset.act === 'csv-v') exportVoucherCsv(state.records, '全部傳票-' + today() + '.csv');
  });

  // ---------- guide ----------
  function je(lines, note) {
    return '<div class="je">' + lines.map(function (l) { return '<div class="' + (l[0] === '貸' ? 'cr' : '') + '">' + l[0] + '：' + l[1] + '</div>'; }).join('') + (note ? '<span class="x">' + note + '</span>' : '') + '</div>';
  }
  function renderGuide() {
    var el = $('#v-guide');
    if (el.dataset.done) return;
    el.dataset.done = 1;
    el.innerHTML = '<div class="card guide">' +
      '<div class="row no-print" style="justify-content:flex-end"><button class="btn sm" data-act="print">列印這份說明</button></div>' +
      '<h3>一、兩個時點、兩個匯率</h3>' +
      '<p>每一筆進出口都分兩段入帳：<b>報關時</b>依報單入帳（入帳匯率），<b>收付款時</b>依水單沖帳（結匯匯率）。兩個匯率的差額，就是已實現的兌換利益或兌換損失。</p>' +
      '<ul><li><b>入帳匯率</b>：實務多用報單上的海關報關匯率（關務署每旬公告），或交易日銀行即期匯率。選一種後前後一致。</li>' +
      '<li><b>結匯匯率</b>：看水單。出口收款結售台幣用銀行<b>買入</b>匯率；進口付款結購外幣用銀行<b>賣出</b>匯率。</li></ul>' +
      '<p class="law">查核準則第15-2條：外銷貨物列為報關日所屬年度的銷貨收入，不是收款日。</p>' +

      '<h3>二、出口報單 → 外銷收入</h3>' +
      je([['借', '應收帳款—國外客戶（外幣×入帳匯率）'], ['貸', '銷貨收入—外銷']], '外銷適用營業稅零稅率，所以沒有銷項稅額。') +
      '<p>收到貨款（買匯水單）：</p>' +
      je([['借', '銀行存款（水單實入台幣）'], ['借', '手續費（國內手續費、郵電費、國外銀行扣款）'], ['借', '兌換損失（結匯匯率 < 入帳匯率時）'], ['貸', '應收帳款—國外客戶（外幣×入帳匯率）'], ['貸', '兌換利益（結匯匯率 > 入帳匯率時)']]) +
      '<p>例：報單 USD 4,000 @32.05 入帳 128,200。收款時國外銀行扣 USD 15，實收 USD 3,985，結匯 @32.30。實收台幣加國外費用折台幣，合計 129,201，比帳面多 1,001，列兌換利益。</p>' +

      '<h3>三、進口報單 → 進貨與進口稅費</h3>' +
      je([['借', '進貨（外幣×入帳匯率）'], ['貸', '應付帳款—國外供應商']]) +
      je([['借', '進貨（進口稅、推廣貿易服務費、貨物稅）'], ['借', '進項稅額（海關代徵營業稅）'], ['貸', '銀行存款（或應付費用—報關行代墊）']], '查核準則第90條：進口貨物的關稅列為貨物成本。營業稅憑海關代徵營業稅繳納證扣抵。') +
      '<p>付款（賣匯水單）：</p>' +
      je([['借', '應付帳款—國外供應商（外幣×入帳匯率）'], ['借', '手續費'], ['借', '兌換損失（結匯匯率 > 入帳匯率時）'], ['貸', '銀行存款（結購台幣＋手續費）'], ['貸', '兌換利益（結匯匯率 < 入帳匯率時）']]) +
      '<p class="law">查核準則第29、98條：國外進銷貨的入帳匯率與結匯匯率差額，列當年度兌換利益或損失，不用回頭調整外銷收入或進貨成本。兌換損益要有明細計算表，可用先進先出法或移動平均法。</p>' +

      '<h3>四、先收款或先付款（預收／預付）</h3>' +
      '<p>水單日期早於報關日，就是預收貨款或預付貨款，按水單匯率入帳。預收、預付屬非貨幣性項目（IFRIC 22），報關時按原預收或預付金額沖轉，<b>不產生兌換損益</b>。只有尚未收付的部分按報單匯率掛應收或應付。</p>' +
      je([['借', '銀行存款'], ['貸', '預收貨款（外幣×水單匯率）']], '出口預收') +
      je([['借', '預收貨款（原入帳台幣）'], ['借', '應收帳款（未收外幣×報單匯率）'], ['貸', '銷貨收入—外銷']], '報關時') +
      '<p>如果公司習慣外銷收入一律按報單匯率入帳，可到「設定」切換。預收部分的匯率差額，會在報關日列為兌換損益。</p>' +

      '<h3>五、分批收付款</h3>' +
      '<p>一張報單可以對多張水單。每張水單只沖它那部分外幣，帳面金額按入帳匯率計算。最後一筆沖掉剩餘帳面金額，避免尾差。</p>' +

      '<h3>六、外匯存款</h3>' +
      '<p>出口款存入外匯存款、沒有結售時，按當日即期匯率記入外幣存款，兌換損益照樣在沖應收時認列。之後外幣存款結售或付款，再依外存的帳面匯率（先進先出或移動平均）計算兌換損益。用外匯存款付進口貨款時，水單匯率欄請填外存帳面匯率。</p>' +

      '<h3>七、月底、年底的期末評價</h3>' +
      '<p>財務會計上，還沒結清的外幣應收、應付帳款（以及外幣存款）要按期末匯率評價，差額列未實現兌換損益，次期初迴轉。預收、預付貨款不評價。</p>' +
      je([['借', '應收帳款'], ['貸', '未實現兌換利益']], '出口應收、期末匯率上升時') +
      '<p class="law">稅務上，僅因匯率調整產生的帳面差額不能列為收益或損失（查核準則第29、98條第1款）。申報營所稅時，未實現兌換利益要減除、損失要加回。</p>' +

      '<h3>八、要留的憑證</h3>' +
      '<ul><li>出口：出口報單、商業發票、買匯水單或出口結匯證實書、外幣存款存摺明細</li>' +
      '<li>進口：進口報單、商業發票、海關進口貨物各項稅費繳納證（含營業稅扣抵聯）、賣匯水單或進口結匯證實書</li>' +
      '<li>兌換損益明細計算表（本工具的「兌換損益總表」可直接列印）</li></ul>' +
      '<p class="law">本說明依營利事業所得稅查核準則整理，供實務參考。實際會計政策請依公司規定與會計師意見。</p></div>';
  }
  $('#v-guide').addEventListener('click', function (e) { if (e.target.closest('[data-act=print]')) printView('guide'); });

  // ---------- settings ----------
  function renderSettings() {
    var S = state.settings, el = $('#v-settings');
    var h = '<div class="card"><h2>公司與表單</h2><div class="grid">' +
      '<label class="f full"><span>公司名稱 <em>(印在傳票上)</em></span><input data-s="company" value="' + esc(S.company) + '"></label>' +
      '<label class="f"><span>日期格式</span><select data-s="dateFmt"><option value="roc"' + (S.dateFmt === 'roc' ? ' selected' : '') + '>民國（115/12/17）</option><option value="ad"' + (S.dateFmt === 'ad' ? ' selected' : '') + '>西元（2026/12/17）</option></select></label>' +
      '<label class="f"><span>簽核欄 <em>(逗號分隔)</em></span><input data-s="signs" value="' + esc(S.signs) + '"></label>' +
      '<label class="f full"><span>預收／預付貨款的入帳方式</span><select data-s="prepay">' +
      '<option value="ifric22"' + (S.prepay !== 'declrate' ? ' selected' : '') + '>按預收／預付時匯率沖轉，不產生兌換損益（IFRIC 22，建議）</option>' +
      '<option value="declrate"' + (S.prepay === 'declrate' ? ' selected' : '') + '>收入／進貨全額按報單匯率，差額列兌換損益</option></select></label>' +
      '</div></div>';
    h += '<div class="card"><h2>會計科目 <small>改成貴公司科目表，代號可留白</small></h2>' +
      '<div class="acc-row" style="font-size:12px;color:var(--muted)"><div>用途</div><div>代號</div><div>科目名稱</div></div>';
    Object.keys(E.DEFAULT_ACC).forEach(function (k) {
      h += '<div class="acc-row"><div class="lab">' + esc(E.ACC_LABEL[k]) + '</div><input data-code="' + k + '" value="' + esc(S.code[k] || '') + '" inputmode="numeric" placeholder="—"><input data-acc="' + k + '" value="' + esc(S.acc[k]) + '"></div>';
    });
    h += '<p class="hint">應收／應付帳款、預收／預付貨款後面會自動加上「—客戶或供應商名稱」。填了代號，傳票會多一欄科目代號。</p>' +
      '<div class="row" style="margin-top:10px"><button class="btn sm" data-act="reset-acc">還原預設科目</button><span class="spacer"></span><button class="btn sm danger" data-act="wipe">清除所有報單資料</button></div></div>';
    el.innerHTML = h;
  }
  $('#v-settings').addEventListener('input', function (e) {
    var t = e.target, S = state.settings;
    if (t.dataset.s) S[t.dataset.s] = t.value;
    else if (t.dataset.acc) S.acc[t.dataset.acc] = t.value.trim() || E.DEFAULT_ACC[t.dataset.acc];
    else if (t.dataset.code) S.code[t.dataset.code] = t.value.trim();
    save();
  });
  $('#v-settings').addEventListener('change', function (e) { if (e.target.dataset.s) { state.settings[e.target.dataset.s] = e.target.value; save(); } });
  $('#v-settings').addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]'); if (!b) return;
    if (b.dataset.act === 'reset-acc') { state.settings.acc = Object.assign({}, E.DEFAULT_ACC); state.settings.code = {}; save(); renderSettings(); toast('已還原預設科目'); }
    else if (b.dataset.act === 'wipe') {
      if (!confirm('確定清除這台裝置上的所有報單與水單？建議先匯出備份。')) return;
      state.records = []; state.currentId = null; save(); toast('已清除'); setView('list');
    }
  });

  // ---------- boot ----------
  setView(state.view === 'edit' && !cur() ? 'list' : state.view);
})();
