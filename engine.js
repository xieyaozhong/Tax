/* 報單・水單入帳引擎：產生會計分錄、兌換損益明細
 * 可在瀏覽器（window.FxEngine）與 Node（module.exports）使用 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FxEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var EPS = 1e-9;

  var DEFAULT_ACC = {
    bank: '銀行存款',
    fxdep: '外幣存款',
    ar: '應收帳款',
    ap: '應付帳款',
    advRecv: '預收貨款',
    advPay: '預付貨款',
    sales: '銷貨收入—外銷',
    purchase: '進貨',
    inputVat: '進項稅額',
    accrued: '應付費用—報關行',
    fee: '手續費',
    gain: '兌換利益',
    loss: '兌換損失',
    ugain: '未實現兌換利益',
    uloss: '未實現兌換損失'
  };

  var ACC_LABEL = {
    bank: '台幣銀行存款',
    fxdep: '外幣存款（外匯存款）',
    ar: '應收帳款（出口）',
    ap: '應付帳款（進口）',
    advRecv: '預收貨款（出口先收款）',
    advPay: '預付貨款（進口先付款）',
    sales: '外銷收入',
    purchase: '進貨／存貨',
    inputVat: '進項稅額（海關代徵營業稅）',
    accrued: '應付費用（報關行代墊稅費）',
    fee: '銀行手續費',
    gain: '兌換利益（已實現）',
    loss: '兌換損失（已實現）',
    ugain: '未實現兌換利益（期末評價）',
    uloss: '未實現兌換損失（期末評價）'
  };

  var ZERO_DEC = { JPY: 1, KRW: 1, VND: 1, IDR: 1, TWD: 1 };

  function num(v) {
    if (v === null || v === undefined) return 0;
    var n = Number(String(v).replace(/[,\s]/g, ''));
    return isFinite(n) ? n : 0;
  }
  function hasVal(v) {
    return v !== null && v !== undefined && String(v).trim() !== '' && isFinite(Number(String(v).replace(/[,\s]/g, '')));
  }
  // 四捨五入到元（負數同樣以絕對值四捨五入）
  function r0(v) {
    var s = v < 0 ? -1 : 1;
    return s * Math.round(Math.abs(v) + 1e-7);
  }
  function fmtTwd(n) {
    if (!n) return n === 0 ? '0' : '';
    return r0(n).toLocaleString('en-US');
  }
  function fmtFx(n, cur) {
    var d = ZERO_DEC[(cur || '').toUpperCase()] ? 0 : 2;
    return Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: Math.max(d, 4) });
  }
  function fmtRate(r) {
    if (!r) return '';
    var s = String(Number(Number(r).toFixed(6)));
    if (s.indexOf('.') < 0) s += '.00';
    else if (s.split('.')[1].length < 2) s += '0';
    return s;
  }
  function nextDay(d) {
    var t = new Date(d + 'T00:00:00Z');
    if (isNaN(t)) return d;
    t.setUTCDate(t.getUTCDate() + 1);
    return t.toISOString().slice(0, 10);
  }

  function Voucher(date, title, refs, attach) {
    this.date = date || '';
    this.title = title;
    this.refs = refs || '';
    this.attach = attach || '';
    this.lines = [];
  }
  // 金額為負時自動轉到另一邊，確保借貸平衡
  Voucher.prototype.add = function (acc, memo, amt, side) {
    amt = r0(amt);
    if (!amt) return this;
    if (amt < 0) { amt = -amt; side = side === 'dr' ? 'cr' : 'dr'; }
    this.lines.push({ acc: acc, memo: memo || '', dr: side === 'dr' ? amt : 0, cr: side === 'cr' ? amt : 0 });
    return this;
  };
  Voucher.prototype.finish = function () {
    var dr = this.lines.filter(function (l) { return l.dr; });
    var cr = this.lines.filter(function (l) { return l.cr; });
    this.lines = dr.concat(cr);
    this.totalDr = dr.reduce(function (s, l) { return s + l.dr; }, 0);
    this.totalCr = cr.reduce(function (s, l) { return s + l.cr; }, 0);
    this.balanced = this.totalDr === this.totalCr;
    return this;
  };

  /**
   * rec: 一張報單與其水單
   * opts: { acc: 科目名稱, prepay: 'ifric22' | 'declrate' }
   */
  function compute(rec, opts) {
    opts = opts || {};
    var A = Object.assign({}, DEFAULT_ACC, opts.acc || {});
    var prepayMode = opts.prepay === 'declrate' ? 'declrate' : 'ifric22';
    var isEx = rec.type !== 'import';
    var cur = (rec.currency || '').trim().toUpperCase() || '外幣';
    var party = (rec.party || '').trim();
    var P = party ? '—' + party : '';
    var F = num(rec.amountFx);
    var R = num(rec.declRate);
    var D = rec.declDate || '';
    var declNo = (rec.declNo || '').trim();
    var fx = function (n) { return cur + ' ' + fmtFx(n, cur); };
    var rt = fmtRate;

    var out = {
      vouchers: [], rows: [], warnings: [], slipInfo: {},
      status: { cur: cur, outstandingFx: 0, outstandingTwd: 0, realizedGain: 0, realizedLoss: 0, unrealGain: 0, unrealLoss: 0, prepaidFx: 0, prepaidTwd: 0 }
    };
    var W = function (m) { out.warnings.push(m); };
    var declReady = !!D && F > 0 && R > 0;
    if (!D) W('請填報關日期（出口報單／進口報單放行日）。');
    if (!(F > 0)) W('請填報單外幣金額。');
    if (!(R > 0)) W('請填入帳匯率（報單匯率或交易日即期匯率）。');
    if (R > 0 && cur === 'JPY' && R > 2) W('日圓匯率看起來偏高，請確認（例如 0.2105）。');

    var arName = (isEx ? A.ar : A.ap) + P;
    var advName = (isEx ? A.advRecv : A.advPay) + P;
    var fxdepName = A.fxdep + '（' + cur + '）';
    var declRef = declNo ? (isEx ? '出口報單 ' : '進口報單 ') + declNo : '';
    var seq = 0;
    var mkV = function (date, title, slipNo, attach) {
      seq++;
      var refs = [declRef, slipNo ? '水單 ' + slipNo : ''].filter(Boolean).join('；');
      return new Voucher(date, title, refs, attach);
    };
    var push = function (v) { v.finish(); v.seq = out.vouchers.length + 1; out.vouchers.push(v); return v; };
    var baseRow = function (o) {
      o.cur = cur; o.recordId = rec.id; o.type = rec.type; o.declNo = declNo; o.party = party;
      out.rows.push(o); return o;
    };

    // ---- 整理水單 ----
    var slips = (rec.slips || []).map(function (s, i) {
      var f = num(s.fx), ff = isEx ? num(s.foreignFee) : 0, rate = num(s.rate), fee = num(s.fee);
      var twdAuto = r0(f * rate);
      var twd = hasVal(s.twd) ? r0(num(s.twd)) : twdAuto;
      return {
        id: s.id, idx: i, date: s.date || '', no: (s.no || '').trim(), mode: s.mode === 'fxdep' ? 'fxdep' : 'twd',
        fx: f, ff: ff, rate: rate, fee: fee, twd: twd, twdAuto: twdAuto, ffTwd: r0(ff * rate), gross: f + ff
      };
    }).filter(function (s) { return s.fx > 0 || s.ff > 0; });
    slips.sort(function (a, b) {
      return (a.date || '9999-99-99').localeCompare(b.date || '9999-99-99') || a.idx - b.idx;
    });
    slips.forEach(function (s) {
      if (!(s.rate > 0)) W('水單' + (s.no ? ' ' + s.no : '') + (s.date ? '（' + s.date + '）' : '') + ' 尚未填匯率。');
      if (!s.date) W('有水單尚未填日期，暫時視為報關後收付款。');
      if (hasVal((rec.slips[s.idx] || {}).twd) && Math.abs(s.twd - s.twdAuto) > Math.max(2, s.twdAuto * 0.002))
        W('水單' + (s.no ? ' ' + s.no : '') + ' 台幣金額與「外幣×匯率」相差 ' + fmtTwd(s.twd - s.twdAuto) + ' 元，請核對水單。');
    });

    var pre = D ? slips.filter(function (s) { return s.date && s.date < D; }) : [];
    var post = slips.filter(function (s) { return pre.indexOf(s) < 0; });

    // ---- 1. 預收／預付（報關前的水單）----
    var preFx = 0, preTwd = 0;
    pre.forEach(function (s) {
      var v;
      if (isEx) {
        var gTwd = s.twd + s.ffTwd;
        v = mkV(s.date, '預收貨款（報關前收款）', s.no, '水單（買匯水單）1 張');
        if (s.mode === 'fxdep') v.add(fxdepName, '存入外匯存款 ' + fx(s.fx) + ' @' + rt(s.rate), s.twd, 'dr');
        else v.add(A.bank, '結售 ' + fx(s.fx) + ' @' + rt(s.rate) + (s.fee ? '，已扣手續費 ' + fmtTwd(s.fee) : ''), s.twd - s.fee, 'dr');
        v.add(A.fee, feeMemo(s, true), s.fee + s.ffTwd, 'dr');
        v.add(advName, '預收' + (party ? ' ' + party + ' ' : '') + '貨款 ' + fx(s.gross) + ' @' + rt(s.rate), gTwd, 'cr');
        if (s.mode === 'fxdep') v.add(A.bank, '支付匯入手續費', s.fee, 'cr');
        preFx += s.gross; preTwd += gTwd;
        out.slipInfo[s.id] = { kind: '預收', gain: 0, loss: 0 };
        baseRow({ kind: 'pre', date: s.date, slipNo: s.no, memo: '預收貨款（非貨幣性項目，不認列兌換損益）', fx: s.gross, bookRate: null, book: null, rate: s.rate, actual: gTwd, gain: 0, loss: 0 });
      } else {
        v = mkV(s.date, '預付貨款（報關前付款）', s.no, '水單（賣匯水單）1 張');
        v.add(advName, '預付' + (party ? ' ' + party + ' ' : '') + '貨款 ' + fx(s.fx) + ' @' + rt(s.rate), s.twd, 'dr');
        v.add(A.fee, feeMemo(s, false), s.fee, 'dr');
        if (s.mode === 'fxdep') {
          v.add(fxdepName, '外匯存款匯出 ' + fx(s.fx) + ' @' + rt(s.rate) + '（外存帳面匯率）', s.twd, 'cr');
          v.add(A.bank, '支付匯出手續費', s.fee, 'cr');
        } else v.add(A.bank, '結購 ' + fx(s.fx) + ' @' + rt(s.rate) + (s.fee ? '，含手續費 ' + fmtTwd(s.fee) : ''), s.twd + s.fee, 'cr');
        preFx += s.fx; preTwd += s.twd;
        out.slipInfo[s.id] = { kind: '預付', gain: 0, loss: 0 };
        baseRow({ kind: 'pre', date: s.date, slipNo: s.no, memo: '預付貨款（非貨幣性項目，不認列兌換損益）', fx: s.fx, bookRate: null, book: null, rate: s.rate, actual: s.twd, gain: 0, loss: 0 });
      }
      push(v);
    });
    out.status.prepaidFx = preFx; out.status.prepaidTwd = preTwd;

    // ---- 2. 報關 ----
    var outFx = 0, outTwd = 0;
    if (declReady) {
      var applied = Math.min(preFx, F);
      var appliedTwd = preFx > 0 ? (Math.abs(applied - preFx) < EPS ? preTwd : r0(preTwd * applied / preFx)) : 0;
      var remainFx = F - applied;
      var remainTwd = r0(remainFx * R);
      var base, diff = 0;
      if (prepayMode === 'ifric22' || applied <= EPS) base = appliedTwd + remainTwd;
      else { base = r0(F * R); diff = base - appliedTwd - remainTwd; }
      out.status.base = base;
      if (preFx > F + EPS) W((isEx ? '預收' : '預付') + '金額超過報單金額，' + fx(preFx - F) + '（台幣 ' + fmtTwd(preTwd - appliedTwd) + '）仍掛在' + advName + '。');

      var v;
      if (isEx) {
        v = mkV(D, '出口報關—認列外銷收入', '', '出口報單、商業發票各 1 張');
        if (appliedTwd) v.add(advName, '沖轉預收 ' + fx(applied) + '（按預收時匯率）', appliedTwd, 'dr');
        if (remainTwd) v.add(arName, fx(remainFx) + ' @' + rt(R), remainTwd, 'dr');
        if (diff > 0) v.add(A.loss, '預收匯率與報單匯率差額', diff, 'dr');
        if (diff < 0) v.add(A.gain, '預收匯率與報單匯率差額', -diff, 'cr');
        v.add(A.sales, '外銷' + (party ? ' ' + party : '') + ' ' + fx(F) + (applied > EPS && prepayMode === 'ifric22' ? '' : ' @' + rt(R)) + '（零稅率）', base, 'cr');
      } else {
        v = mkV(D, '進口報關—進貨', '', '進口報單、商業發票各 1 張');
        v.add(A.purchase, '進口' + (party ? ' ' + party : '') + ' ' + fx(F) + (applied > EPS && prepayMode === 'ifric22' ? '' : ' @' + rt(R)), base, 'dr');
        if (diff < 0) v.add(A.loss, '預付匯率與報單匯率差額', -diff, 'dr');
        if (appliedTwd) v.add(advName, '沖轉預付 ' + fx(applied) + '（按預付時匯率）', appliedTwd, 'cr');
        if (remainTwd) v.add(arName, fx(remainFx) + ' @' + rt(R), remainTwd, 'cr');
        if (diff > 0) v.add(A.gain, '預付匯率與報單匯率差額', diff, 'cr');
      }
      push(v);
      if (diff) {
        // 出口：diff>0 代表收入入帳 > 實收 → 損失；進口相反
        var g = isEx ? (diff < 0 ? -diff : 0) : (diff > 0 ? diff : 0);
        var l = isEx ? (diff > 0 ? diff : 0) : (diff < 0 ? -diff : 0);
        baseRow({ kind: 'real', date: D, slipNo: '', memo: (isEx ? '預收' : '預付') + '部分改按報單匯率入帳之差額', fx: applied, bookRate: R, book: base - remainTwd, rate: applied ? appliedTwd / applied : 0, actual: appliedTwd, gain: g, loss: l });
        out.status.realizedGain += g; out.status.realizedLoss += l;
      }

      // 進口稅費
      if (!isEx) {
        var duty = r0(num(rec.importDuty)), cty = r0(num(rec.commodityTax)), tfee = r0(num(rec.tradeFee)), oth = r0(num(rec.otherTax)), vat = r0(num(rec.vat));
        if (duty + cty + tfee + oth + vat) {
          var vt = mkV(D, '進口報關—繳納進口稅費', '', '海關進口貨物各項稅費繳納證 1 張');
          vt.add(A.purchase, '進口稅（關稅）', duty, 'dr');
          vt.add(A.purchase, '貨物稅', cty, 'dr');
          vt.add(A.purchase, '推廣貿易服務費', tfee, 'dr');
          vt.add(A.purchase, '其他進口稅費', oth, 'dr');
          vt.add(A.inputVat, '海關代徵營業稅', vat, 'dr');
          vt.add(rec.taxPaidBy === 'broker' ? A.accrued : A.bank, rec.taxPaidBy === 'broker' ? '報關行代墊進口稅費' : '繳納進口稅費', duty + cty + tfee + oth + vat, 'cr');
          push(vt);
        }
        if (hasVal(rec.dutiablePrice) && vat) {
          var expect = r0((num(rec.dutiablePrice) + duty + cty) * 0.05);
          if (Math.abs(expect - vat) > 2) W('營業稅與（完稅價格＋進口稅＋貨物稅）×5% = ' + fmtTwd(expect) + ' 不符，請核對進口報單（菸酒稅等也會計入稅基）。');
        }
      }
      outFx = remainFx; outTwd = remainTwd;
    }

    // ---- 3. 報關後收付款，與期末評價 ----
    var rv = rec.reval || {};
    var reverse = rv.reverse !== false;
    var items = (Array.isArray(rv.items) && rv.items.length ? rv.items : (rv.date ? [{ date: rv.date, rate: rv.rate }] : []))
      .map(function (x) { return { date: x.date || '', rate: num(x.rate) }; })
      .filter(function (x) { return x.date && x.rate > 0; })
      .sort(function (a, b) { return a.date.localeCompare(b.date); });
    var revals = [];
    if (rv.enabled && declReady) {
      items.forEach(function (x) {
        if (x.date < D) W('評價日 ' + x.date + ' 早於報關日，略過。');
        else revals.push(x);
      });
      if (!items.length) W('已勾選期末評價，請填評價日與期末匯率。');
    }
    var bookRate = R;
    function doReval(x) {
      if (Math.abs(outFx) < EPS) { out.status.revalNote = x.date + ' 已無外幣餘額，免評價。'; return; }
      var newTwd = r0(outFx * x.rate);
      var adj = newTwd - outTwd;
      out.status.lastReval = { date: x.date, fx: outFx, book: outTwd, rate: x.rate, value: newTwd, adj: adj, gain: 0, loss: 0 };
      if (!adj) return;
      var memo = fx(outFx) + ' 按期末匯率 ' + rt(x.rate) + ' 評價（帳面 ' + fmtTwd(outTwd) + '）';
      var v = mkV(x.date, '期末外幣評價（未實現兌換損益）', '', '期末匯率資料 1 份');
      var gain = 0, loss = 0;
      if (isEx) {
        if (adj > 0) { v.add(arName, memo, adj, 'dr'); v.add(A.ugain, '外幣應收帳款評價', adj, 'cr'); gain = adj; }
        else { v.add(A.uloss, '外幣應收帳款評價', -adj, 'dr'); v.add(arName, memo, -adj, 'cr'); loss = -adj; }
      } else {
        if (adj > 0) { v.add(A.uloss, '外幣應付帳款評價', adj, 'dr'); v.add(arName, memo, adj, 'cr'); loss = adj; }
        else { v.add(arName, memo, -adj, 'dr'); v.add(A.ugain, '外幣應付帳款評價', -adj, 'cr'); gain = -adj; }
      }
      push(v);
      out.status.lastReval.gain = gain; out.status.lastReval.loss = loss;
      out.status.unrealGain += gain; out.status.unrealLoss += loss;
      baseRow({ kind: 'unreal', date: x.date, slipNo: '', memo: '期末評價（未實現，報稅時帳外調整）', fx: outFx, bookRate: bookRate, book: outTwd, rate: x.rate, actual: newTwd, gain: gain, loss: loss });
      if (reverse) {
        var rd = nextDay(x.date);
        var v2 = mkV(rd, '迴轉上期期末評價', '', '');
        v.lines.forEach(function (l) { v2.add(l.acc, '迴轉：' + l.memo, l.dr || l.cr, l.dr ? 'cr' : 'dr'); });
        push(v2);
        out.status.unrealGain -= gain; out.status.unrealLoss -= loss;
        baseRow({ kind: 'unreal', date: rd, slipNo: '', memo: '迴轉 ' + x.date + ' 期末評價', fx: outFx, bookRate: null, book: null, rate: null, actual: null, gain: -gain, loss: -loss, reversal: true });
      } else {
        // 不迴轉：評價後的金額成為新的帳面金額
        outTwd = newTwd; bookRate = x.rate;
      }
    }
    var ri = 0;
    function revalsBefore(date) {
      while (ri < revals.length && (!date || revals[ri].date < date)) doReval(revals[ri++]);
    }

    post.forEach(function (s) {
      if (declReady && s.date) revalsBefore(s.date);
      if (!declReady) {
        out.slipInfo[s.id] = { kind: '待報關', gain: 0, loss: 0 };
        return;
      }
      var settleFx = isEx ? s.gross : s.fx;
      var full = Math.abs(settleFx - outFx) < 1e-6;
      if (settleFx > outFx + 1e-6) W('水單' + (s.no ? ' ' + s.no : '') + (s.date ? '（' + s.date + '）' : '') + ' 沖銷 ' + fx(settleFx) + '，超過' + (isEx ? '應收' : '應付') + '餘額 ' + fx(Math.max(outFx, 0)) + '。');
      var book = full ? outTwd : r0(settleFx * bookRate);
      var bookLbl = bookRate === R ? '入帳匯率 ' + rt(R) : '評價後匯率 ' + rt(bookRate);
      outFx -= settleFx; outTwd -= book;
      if (Math.abs(outFx) < 1e-6) outFx = 0;
      var v, actual, d, gain = 0, loss = 0;
      if (isEx) {
        actual = s.twd + s.ffTwd;
        d = actual - book;
        v = mkV(s.date, '收款—沖銷應收帳款', s.no, '水單（買匯水單／出口結匯證實書）1 張');
        if (s.mode === 'fxdep') v.add(fxdepName, '存入外匯存款 ' + fx(s.fx) + ' @' + rt(s.rate), s.twd, 'dr');
        else v.add(A.bank, '結售 ' + fx(s.fx) + ' @' + rt(s.rate) + (s.fee ? '，已扣手續費 ' + fmtTwd(s.fee) : ''), s.twd - s.fee, 'dr');
        v.add(A.fee, feeMemo(s, true), s.fee + s.ffTwd, 'dr');
        if (d < 0) v.add(A.loss, '結匯 ' + rt(s.rate) + ' 低於帳面 ' + rt(bookRate) + '，' + fx(settleFx), -d, 'dr');
        v.add(arName, '沖銷 ' + fx(settleFx) + ' @' + bookLbl, book, 'cr');
        if (d > 0) v.add(A.gain, '結匯 ' + rt(s.rate) + ' 高於帳面 ' + rt(bookRate) + '，' + fx(settleFx), d, 'cr');
        if (s.mode === 'fxdep') v.add(A.bank, '支付匯入手續費', s.fee, 'cr');
        gain = d > 0 ? d : 0; loss = d < 0 ? -d : 0;
      } else {
        actual = s.twd;
        d = book - actual;
        v = mkV(s.date, '付款—沖銷應付帳款', s.no, '水單（賣匯水單／進口結匯證實書）1 張');
        v.add(arName, '沖銷 ' + fx(settleFx) + ' @' + bookLbl, book, 'dr');
        v.add(A.fee, feeMemo(s, false), s.fee, 'dr');
        if (d < 0) v.add(A.loss, '結購 ' + rt(s.rate) + ' 高於帳面 ' + rt(bookRate) + '，' + fx(settleFx), -d, 'dr');
        if (s.mode === 'fxdep') {
          v.add(fxdepName, '外匯存款匯出 ' + fx(s.fx) + ' @' + rt(s.rate) + '（外存帳面匯率）', s.twd, 'cr');
          v.add(A.bank, '支付匯出手續費', s.fee, 'cr');
        } else v.add(A.bank, '結購 ' + fx(s.fx) + ' @' + rt(s.rate) + (s.fee ? '，含手續費 ' + fmtTwd(s.fee) : ''), s.twd + s.fee, 'cr');
        if (d > 0) v.add(A.gain, '結購 ' + rt(s.rate) + ' 低於帳面 ' + rt(bookRate) + '，' + fx(settleFx), d, 'cr');
        gain = d > 0 ? d : 0; loss = d < 0 ? -d : 0;
      }
      push(v);
      out.status.realizedGain += gain; out.status.realizedLoss += loss;
      out.slipInfo[s.id] = { kind: isEx ? '收款' : '付款', gain: gain, loss: loss, book: book, actual: actual };
      baseRow({ kind: 'real', date: s.date, slipNo: s.no, memo: isEx ? '出口收款結匯' : '進口付款結匯', fx: settleFx, bookRate: bookRate, book: book, rate: s.rate, actual: actual, gain: gain, loss: loss });
    });
    if (declReady) revalsBefore(null);

    out.status.outstandingFx = outFx;
    out.status.outstandingTwd = outTwd;
    out.status.declReady = declReady;
    out.vouchers.forEach(function (v) { if (!v.balanced) W('分錄借貸不平衡：' + v.title + '（請回報）'); });
    return out;

    function feeMemo(s, ex) {
      var parts = [];
      if (ex && s.ff) parts.push('國外費用 ' + fx(s.ff) + ' @' + rt(s.rate) + ' = ' + fmtTwd(s.ffTwd));
      if (s.fee) parts.push((ex ? '匯入' : '匯出') + '手續費／郵電費 ' + fmtTwd(s.fee));
      return parts.join('；');
    }
  }

  // 進口稅費試算（以報單實際金額為準）
  function estimateImportTax(dutiablePrice, dutyRatePct, commodityRatePct) {
    var dp = num(dutiablePrice);
    var duty = r0(dp * num(dutyRatePct) / 100);
    var cty = r0((dp + duty) * num(commodityRatePct) / 100);
    var tfee = r0(dp * 0.0004);
    var vat = r0((dp + duty + cty) * 0.05);
    return { importDuty: duty, commodityTax: cty, tradeFee: tfee, vat: vat };
  }

  return {
    compute: compute, estimateImportTax: estimateImportTax,
    DEFAULT_ACC: DEFAULT_ACC, ACC_LABEL: ACC_LABEL,
    num: num, hasVal: hasVal, r0: r0, fmtTwd: fmtTwd, fmtFx: fmtFx, fmtRate: fmtRate, nextDay: nextDay
  };
});
