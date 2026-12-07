/* Ported from the Team Dashboard 2.0 calculator. Data comes from calc-data.js,
   which is baked from the Google Sheet: formulas mirror the 'TEST 2.0' tab,
   prices from the 'ProductList' tab. */
var DATA = window.CALC_DATA || {};

/* ============================================================
 * app-calc.js - Change / Upsell / Return refund calculators
 *
 * Mirrors the "TEST 2.0" tab of the product price sheet exactly:
 *
 *   CHANGE MAIN ITEM   item refund = originalPrice - newPrice + newPrice*tax
 *                      shipping part = sfDeduction + sfDeduction*tax
 *                      total refund  = SUM(item refunds) + shipping part
 *                      new order     = orderTotal - total refund
 *
 *   UPSELL REFUND      refund = price + price*tax
 *                      total  = SUM(refunds); new order = orderTotal - total
 *
 *   RETURN REFUND      cost = price + price*tax  (per deducted item)
 *                      shipping = fee + fee*tax
 *                      total refund = orderTotal - (SUM(costs) + shipping + restocking)
 *
 *   ORDER TOTAL        total = SUM(costs) + shipping(with tax)
 *
 * Prices / lists are baked hourly from ProductList (DATA.calcProducts) so the
 * page never calls Google and always matches the sheet prices.
 * ============================================================ */

var CALC_TAB = 'change';
var CALC_ROWS = { change: [{}], upsell: [{}], ret: [{}], order: [{}] };
var CALC_VALS = {
  change: { tax: '', sf: '', orderTotal: '', state: '', ha: false },
  upsell: { tax: '', orderTotal: '', state: '', ha: false },
  ret:    { tax: '', orderTotal: '', shipping: '', restock: '', state: '', ha: false },
  order:  { tax: '', shipping: '', state: '', ha: false }
};
var CALC_DEFAULTS = {
  change: { tax: '', sf: '', orderTotal: '', state: '', ha: false },
  upsell: { tax: '', orderTotal: '', state: '', ha: false },
  ret:    { tax: '', orderTotal: '', shipping: '', restock: '', state: '', ha: false },
  order:  { tax: '', shipping: '', state: '', ha: false }
};

/* State-level sales tax rates, Tax Foundation "State & Local Sales Tax Rates"
 * as of 1 January 2026. These are STATE rates. The tax field is locked: it is
 * always the selected state's rate, so nobody can quietly overwrite it.
 */
var US_STATE_TAX = [
  ['Alabama', 4.000], ['Alaska', 0.000], ['Arizona', 5.600], ['Arkansas', 6.500],
  ['California', 7.250], ['Colorado', 2.900], ['Connecticut', 6.350], ['Delaware', 0.000],
  ['District of Columbia', 6.000], ['Florida', 6.000], ['Georgia', 4.000], ['Hawaii', 4.000],
  ['Idaho', 6.000], ['Illinois', 6.250], ['Indiana', 7.000], ['Iowa', 6.000],
  ['Kansas', 6.500], ['Kentucky', 6.000], ['Louisiana', 5.000], ['Maine', 5.500],
  ['Maryland', 6.000], ['Massachusetts', 6.250], ['Michigan', 6.000], ['Minnesota', 6.875],
  ['Mississippi', 7.000], ['Missouri', 4.225], ['Montana', 0.000], ['Nebraska', 5.500],
  ['Nevada', 6.850], ['New Hampshire', 0.000], ['New Jersey', 6.625], ['New Mexico', 4.875],
  ['New York', 4.000], ['North Carolina', 4.750], ['North Dakota', 5.000], ['Ohio', 5.750],
  ['Oklahoma', 4.500], ['Oregon', 0.000], ['Pennsylvania', 6.000], ['Rhode Island', 7.000],
  ['South Carolina', 6.000], ['South Dakota', 4.200], ['Tennessee', 7.000], ['Texas', 6.250],
  ['Utah', 6.100], ['Vermont', 6.000], ['Virginia', 5.300], ['Washington', 6.500],
  ['West Virginia', 6.000], ['Wisconsin', 5.000], ['Wyoming', 4.000]
];

/* Hearing-aid sales-tax policy by state.
 *   exempt  - hearing aids are exempt
 *   rx      - exempt only with a prescription / licensed-dispenser order
 *   taxable - no hearing-aid exemption
 *   none    - the state has no sales tax at all
 * A state that is not listed is treated as "likely exempt - confirm locally",
 * because most states classify hearing aids as a prosthetic device. Local
 * county/city tax can still apply even where the state exempts the device.
 * Sources: state statutes / DOR notices; Tax Foundation rates as of 2026-01-01.
 */
var HEARING_AID_TAX = {
  'Alaska': 'none', 'Delaware': 'none', 'Montana': 'none',
  'New Hampshire': 'none', 'Oregon': 'none',
  'Alabama': 'exempt', 'Arizona': 'exempt', 'Connecticut': 'exempt',
  'Florida': 'exempt', 'Maryland': 'exempt', 'New York': 'exempt',
  'Tennessee': 'exempt', 'Texas': 'exempt',
  'Arkansas': 'rx', 'Hawaii': 'rx', 'Michigan': 'rx', 'Mississippi': 'rx',
  'Louisiana': 'taxable', 'Oklahoma': 'taxable'
};

function calcHaPolicy(state) {
  if (!state) return '';
  return HEARING_AID_TAX[state] || 'likely';
}

function calcHaLabel(policy) {
  if (policy === 'none') return 'No state sales tax in this state.';
  if (policy === 'exempt') return 'Hearing aids are tax-exempt in this state.';
  if (policy === 'rx') return 'Hearing aids are exempt only with a prescription / dispenser order.';
  if (policy === 'taxable') return 'Hearing aids are taxable in this state \u2014 no exemption.';
  if (policy === 'likely') return 'Hearing aids are usually exempt here \u2014 confirm with the state DOR.';
  return 'Pick a state to see the hearing-aid tax rule.';
}

/* ---------- helpers ---------- */
function calcEl(tag, cls, txt) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (txt !== undefined && txt !== null) e.textContent = txt;
  return e;
}
function calcNum(v) {
  if (v === '' || v === null || v === undefined) return 0;
  var n = Number(String(v).replace(/[$,%\s]/g, ''));
  return isFinite(n) ? n : 0;
}
function calcMoney(n) {
  if (n === null || n === undefined || !isFinite(n)) return '\u2014';
  var neg = n < 0;
  return (neg ? '-\u0024' : '\u0024') + Math.abs(n).toFixed(2);
}
function calcSet(id, txt) {
  var e = document.getElementById(id);
  if (e) e.textContent = txt;
}
function calcProducts(kind) {
  return ((DATA && DATA.calcProducts) || []).filter(function (p) { return p.list === kind; });
}
function calcFind(kind, name) {
  var arr = (DATA && DATA.calcProducts) || [];
  for (var i = 0; i < arr.length; i++) {
    if (arr[i].list === kind && arr[i].name === name) return arr[i];
  }
  return null;
}
function calcPrice(kind, name) {
  var p = calcFind(kind, name);
  return p ? Number(p.price) : null;
}
function calcRestockPrice(label) {
  var arr = (DATA && DATA.calcRefs && DATA.calcRefs.restocking) || [];
  for (var i = 0; i < arr.length; i++) {
    if (arr[i].label === label) return Number(arr[i].price);
  }
  return 0;
}

/** Trim trailing zeros: 6.875 -> "6.875", 7.000 -> "7". */
function calcPctText(v) {
  var s = Number(v).toFixed(3);
  s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s + '%';
}

/** Display text for the locked tax readout. */
function calcTaxText(t) {
  return (t === '' || t === undefined) ? '' : '\uD83D\uDD12 ' + t + '%';
}

/** Zero the tax when a hearing-aid order qualifies for the state exemption. */
function calcApplyHa() {
  var v = CALC_VALS[CALC_TAB];
  var policy = calcHaPolicy(v.state);
  var inp = document.getElementById('calcTax');
  var note = document.getElementById('calcHaNote');

  if (v.ha && policy && policy !== 'taxable') {
    if (v.baseTax === undefined) v.baseTax = v.tax === '' ? '0' : v.tax;
    v.tax = '0';
    if (note) note.textContent = calcHaLabel(policy) + '  Tax set to 0%.';
  } else if (v.ha && policy === 'taxable') {
    if (v.baseTax !== undefined) { v.tax = v.baseTax; v.baseTax = undefined; }
    if (note) note.textContent = calcHaLabel(policy) + '  Tax is kept.';
  } else {
    if (v.baseTax !== undefined) { v.tax = v.baseTax; v.baseTax = undefined; }
    if (note) note.textContent = calcHaLabel(policy);
  }
  if (inp) inp.value = calcTaxText(v.tax);
  calcRecompute();
}

/* ---------- calculator shell ---------- */
/** Device chrome: brand strip, LCD display, then the keypad area. */
function calcShell(opts) {
  var dev = calcEl('div', 'calc-device');

  var brand = calcEl('div', 'calc-brand');
  brand.appendChild(calcEl('span', 'cb-name', 'TEAM DANIELLE'));
  brand.appendChild(calcEl('span', 'cb-model', 'CALC 2.0'));
  dev.appendChild(brand);

  var disp = calcEl('div', 'calc-display');
  var top = calcEl('div', 'calc-display-top');
  top.appendChild(calcEl('span', null, opts.label));
  top.appendChild(calcEl('span', 'cd-state', ''));
  disp.appendChild(top);

  var val = calcEl('div', 'calc-display-val', calcMoney(0));
  val.id = 'calcTotal';
  disp.appendChild(val);
  disp.appendChild(calcEl('div', 'calc-display-sub', opts.sub));

  var lines = calcEl('div', 'calc-display-lines');
  (opts.lines || []).forEach(function (l) {
    var r = calcEl('div', 'calc-display-line');
    r.appendChild(calcEl('span', null, l.label));
    var b = calcEl('b', null, '\u2014');
    b.id = l.id;
    r.appendChild(b);
    lines.appendChild(r);
  });
  if (lines.children.length) disp.appendChild(lines);

  dev.appendChild(disp);

  var keys = calcEl('div', 'calc-keys');
  keys.appendChild(calcEl('div', 'calc-fillbadge', '\u270d Fill these in'));
  keys.appendChild(opts.form);
  dev.appendChild(keys);

  return dev;
}

/* ---------- form pieces ---------- */
function calcRowEl(opts) {
  // opts: {index, kind, twoFields:boolean, row:{orig,item}}
  var row = calcEl('div', 'calc-row' + (opts.twoFields ? '' : ' wide'));
  row.setAttribute('data-row', opts.index);

  if (!opts.twoFields) {
    var l1 = calcEl('label', 'calc-f');
    l1.appendChild(calcEl('span', null, 'Item original price'));
    var inp = document.createElement('input');
    inp.type = 'number';
    inp.step = '0.01';
    inp.min = '0';
    inp.placeholder = '0.00';
    inp.setAttribute('data-k', 'orig');
    inp.value = opts.row.orig || '';
    l1.appendChild(inp);
    row.appendChild(l1);
  }

  var l2 = calcEl('label', 'calc-f');
  l2.appendChild(calcEl('span', null, opts.twoFields ? 'Search item' : 'Search requested item'));
  l2.appendChild(calcCombo(opts.kind, opts.row.item || '', opts.index));
  row.appendChild(l2);

  var del = calcEl('button', 'calc-x', '\u00d7');
  del.type = 'button';
  del.setAttribute('data-del', opts.index);
  del.title = 'Remove this item';
  row.appendChild(del);

  return row;
}

/* Searchable product picker. Typing filters the price list; the dropdown shows
 * the item name and its price, so nobody has to scroll 133 options. */
function calcCombo(kind, value, rowIndex) {
  var wrap = calcEl('div', 'calc-combo');
  var inp = document.createElement('input');
  inp.type = 'text';
  inp.className = 'calc-combo-inp';
  inp.placeholder = 'Type to search\u2026';
  inp.autocomplete = 'off';
  inp.value = value || '';
  wrap.appendChild(inp);

  var list = calcEl('div', 'calc-combo-list');
  list.hidden = true;
  wrap.appendChild(list);

  var items = calcProducts(kind);

  function draw(q) {
    var query = String(q || '').trim().toLowerCase();
    var shown = 0;
    list.innerHTML = '';
    for (var i = 0; i < items.length && shown < 80; i++) {
      var p = items[i];
      if (query && p.name.toLowerCase().indexOf(query) === -1) continue;
      var o = calcEl('div', 'calc-combo-opt' + (shown === 0 ? ' on' : ''));
      o.setAttribute('data-name', p.name);
      o.appendChild(calcEl('b', null, p.name));
      o.appendChild(calcEl('span', null, calcMoney(p.price)));
      list.appendChild(o);
      shown++;
    }
    if (!shown) {
      list.appendChild(calcEl('div', 'calc-combo-empty',
        'No item matches \u201c' + String(q || '') + '\u201d'));
    }
  }

  function pick(name) {
    inp.value = name;
    CALC_ROWS[CALC_TAB][rowIndex].item = name;
    list.hidden = true;
    calcRecompute();
  }

  inp.addEventListener('focus', function () {
    draw('');
    list.hidden = false;
  });

  inp.addEventListener('input', function () {
    var v = inp.value;
    var exact = calcFind(kind, v);
    CALC_ROWS[CALC_TAB][rowIndex].item = exact ? exact.name : '';
    draw(v);
    list.hidden = false;
    calcRecompute();
  });

  inp.addEventListener('blur', function () {
    setTimeout(function () { list.hidden = true; }, 130);
  });

  inp.addEventListener('keydown', function (e) {
    var opts = list.querySelectorAll('.calc-combo-opt');
    var cur = list.querySelector('.calc-combo-opt.on');
    var idx = -1;
    for (var i = 0; i < opts.length; i++) if (opts[i] === cur) idx = i;

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!opts.length) return;
      var next = e.key === 'ArrowDown' ? Math.min(idx + 1, opts.length - 1) : Math.max(idx - 1, 0);
      if (cur) cur.classList.remove('on');
      opts[next].classList.add('on');
      opts[next].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      if (cur) { e.preventDefault(); pick(cur.getAttribute('data-name')); }
    } else if (e.key === 'Escape') {
      list.hidden = true;
    }
  });

  list.addEventListener('mousedown', function (e) {
    var opt = e.target.closest ? e.target.closest('.calc-combo-opt') : null;
    if (!opt) return;
    e.preventDefault();
    pick(opt.getAttribute('data-name'));
  });

  return wrap;
}

function calcRenderRows(containerId, opts) {
  var box = document.getElementById(containerId);
  if (!box) return;
  box.innerHTML = '';
  var rows = CALC_ROWS[CALC_TAB];
  rows.forEach(function (r, i) {
    box.appendChild(calcRowEl({ index: i, kind: opts.kind, twoFields: opts.twoFields, row: r }));
  });
}

function calcAddBtn() {
  var b = calcEl('button', 'calc-add', '\u002b Add another item');
  b.type = 'button';
  b.setAttribute('data-add', '1');
  return b;
}

function calcResetBtn() {
  var b = calcEl('button', 'calc-reset', '\u21ba Reset');
  b.type = 'button';
  b.setAttribute('data-reset', '1');
  return b;
}

/** State picker + LOCKED tax readout. Choosing a state fills the rate. */
function calcTaxGroup(tabKey) {
  var wrap = calcEl('div', 'calc-taxtwo');

  var st = calcEl('label', 'calc-f');
  st.appendChild(calcEl('span', null, 'State (sets the tax)'));
  var sel = document.createElement('select');
  sel.id = 'calcState';
  sel.appendChild(new Option('\u2014 select state \u2014', ''));
  US_STATE_TAX.forEach(function (p) {
    var o = new Option(p[0] + '  \u00b7  ' + calcPctText(p[1]), p[0]);
    o.setAttribute('data-rate', String(p[1]));
    sel.appendChild(o);
  });
  if (CALC_VALS[tabKey].state) sel.value = CALC_VALS[tabKey].state;
  st.appendChild(sel);
  wrap.appendChild(st);

  var tax = calcEl('label', 'calc-f');
  var lab = calcEl('span', null, 'Order sales tax ');
  lab.appendChild(calcEl('em', 'calc-lock', '\uD83D\uDD12 locked'));
  tax.appendChild(lab);
  var inp = document.createElement('input');
  inp.type = 'text';
  inp.id = 'calcTax';
  inp.className = 'calc-taxro';
  inp.placeholder = 'pick a state';
  inp.value = calcTaxText(CALC_VALS[tabKey].tax);
  inp.disabled = true;
  inp.title = 'Set automatically from the selected state';
  tax.appendChild(inp);
  wrap.appendChild(tax);

  // hearing-aid exemption control
  var ha = calcEl('label', 'calc-ha');
  var cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.id = 'calcHa';
  cb.checked = !!CALC_VALS[tabKey].ha;
  ha.appendChild(cb);
  ha.appendChild(calcEl('span', null, 'Hearing-aid order (apply tax exemption)'));

  var badge = calcEl('div', 'calc-ha-note');
  badge.id = 'calcHaNote';
  badge.textContent = calcHaLabel(calcHaPolicy(CALC_VALS[tabKey].state));

  var outer = calcEl('div', 'calc-taxwrap');
  outer.appendChild(wrap);
  outer.appendChild(ha);
  outer.appendChild(badge);

  return outer;
}

/* ---------- tab bodies ---------- */
function calcBodyChange() {
  var form = calcEl('div', 'calc-form');

  form.appendChild(calcEl('div', 'sec-head', 'Items being changed'));
  var rows = calcEl('div', null); rows.id = 'calcRows';
  form.appendChild(rows);
  form.appendChild(calcAddBtn());

  form.appendChild(calcEl('div', 'sec-head', 'Order details'));

  var sf = calcEl('label', 'calc-f');
  sf.appendChild(calcEl('span', null, 'Shipping deduction (SF)'));
  var sfSel = document.createElement('select');
  sfSel.id = 'calcSf';
  var sfOpts = (DATA && DATA.calcRefs && DATA.calcRefs.shippingDeductions) || [0, 2, 4, 6, 8];
  sfOpts.forEach(function (v) {
    var o = new Option(calcMoney(v), String(v));
    if (String(CALC_VALS.change.sf) === String(v)) o.selected = true;
    sfSel.appendChild(o);
  });
  sf.appendChild(sfSel);
  form.appendChild(sf);

  form.appendChild(calcTaxGroup('change'));

  var ot = calcEl('label', 'calc-f');
  ot.appendChild(calcEl('span', null, 'Order total'));
  var otIn = document.createElement('input');
  otIn.type = 'number'; otIn.step = '0.01'; otIn.id = 'calcOrderTotal';
  otIn.placeholder = '0.00';
  otIn.value = CALC_VALS.change.orderTotal;
  ot.appendChild(otIn);
  form.appendChild(ot);
  form.appendChild(calcResetBtn());

  return calcShell({
    label: 'TOTAL REFUND',
    sub: 'Refund owed to the customer',
    lines: [
      { id: 'calcNewTotal', label: 'New order total' },
      { id: 'calcSfLine', label: 'Shipping deduction' }
    ],
    form: form
  });
}

function calcBodyUpsell() {
  var form = calcEl('div', 'calc-form');

  form.appendChild(calcEl('div', 'sec-head', 'Upsell items to cancel'));
  var rows = calcEl('div', null); rows.id = 'calcRows';
  form.appendChild(rows);
  form.appendChild(calcAddBtn());

  form.appendChild(calcEl('div', 'sec-head', 'Order details'));
  form.appendChild(calcTaxGroup('upsell'));

  var ot = calcEl('label', 'calc-f');
  ot.appendChild(calcEl('span', null, 'Order total'));
  var otIn = document.createElement('input');
  otIn.type = 'number'; otIn.step = '0.01'; otIn.id = 'calcOrderTotal';
  otIn.placeholder = '0.00'; otIn.value = CALC_VALS.upsell.orderTotal;
  ot.appendChild(otIn);
  form.appendChild(ot);
  form.appendChild(calcResetBtn());

  return calcShell({
    label: 'TOTAL REFUND',
    sub: 'Refund for the cancelled upsells',
    lines: [{ id: 'calcNewTotal', label: 'New order total' }],
    form: form
  });
}

function calcBodyReturn() {
  var form = calcEl('div', 'calc-form');

  form.appendChild(calcEl('div', 'sec-head', 'Items to deduct from the refund'));
  var rows = calcEl('div', null); rows.id = 'calcRows';
  form.appendChild(rows);
  form.appendChild(calcAddBtn());

  form.appendChild(calcEl('div', 'sec-head', 'Order details'));

  var ot = calcEl('label', 'calc-f');
  ot.appendChild(calcEl('span', null, 'Order total'));
  var otIn = document.createElement('input');
  otIn.type = 'number'; otIn.step = '0.01'; otIn.id = 'calcOrderTotal';
  otIn.placeholder = '0.00'; otIn.value = CALC_VALS.ret.orderTotal;
  ot.appendChild(otIn); form.appendChild(ot);

  var ship = calcEl('label', 'calc-f');
  ship.appendChild(calcEl('span', null, 'Shipping fee'));
  var shipSel = document.createElement('select');
  shipSel.id = 'calcShip';
  var fees = (DATA && DATA.calcRefs && DATA.calcRefs.shippingFees) || [];
  shipSel.appendChild(new Option('\u2014 none \u2014', '0'));
  fees.forEach(function (f) {
    var o = new Option(calcMoney(f), String(f));
    if (String(CALC_VALS.ret.shipping) === String(f)) o.selected = true;
    shipSel.appendChild(o);
  });
  ship.appendChild(shipSel); form.appendChild(ship);

  var rest = calcEl('label', 'calc-f');
  rest.appendChild(calcEl('span', null, 'Restocking'));
  var restSel = document.createElement('select');
  restSel.id = 'calcRestock';
  var ropts = (DATA && DATA.calcRefs && DATA.calcRefs.restocking) || [];
  if (!CALC_VALS.ret.restock) {
    var preferred = ropts.filter(function (r) { return r.label === 'Restocking Charged'; })[0] || ropts[0];
    CALC_VALS.ret.restock = preferred ? preferred.label : '';
  }
  ropts.forEach(function (r) {
    var o = new Option(r.label + '  (' + calcMoney(r.price) + ')', r.label);
    if (r.label === CALC_VALS.ret.restock) o.selected = true;
    restSel.appendChild(o);
  });
  rest.appendChild(restSel); form.appendChild(rest);

  form.appendChild(calcTaxGroup('ret'));
  form.appendChild(calcResetBtn());

  return calcShell({
    label: 'TOTAL REFUND',
    sub: 'Order total minus deducted items',
    lines: [
      { id: 'calcItemsLine', label: 'Items deducted' },
      { id: 'calcShipLine', label: 'Shipping fee' },
      { id: 'calcRestockLine', label: 'Restocking' }
    ],
    form: form
  });
}

function calcBodyOrder() {
  var form = calcEl('div', 'calc-form');

  form.appendChild(calcEl('div', 'sec-head', 'Items on the order'));
  var rows = calcEl('div', null); rows.id = 'calcRows';
  form.appendChild(rows);
  form.appendChild(calcAddBtn());

  form.appendChild(calcEl('div', 'sec-head', 'Order details'));

  var ship = calcEl('label', 'calc-f');
  ship.appendChild(calcEl('span', null, 'Shipping fee'));
  var shipSel = document.createElement('select');
  shipSel.id = 'calcShip';
  var fees = (DATA && DATA.calcRefs && DATA.calcRefs.shippingFees) || [];
  shipSel.appendChild(new Option('\u2014 none \u2014', '0'));
  fees.forEach(function (f) {
    var o = new Option(calcMoney(f), String(f));
    if (String(CALC_VALS.order.shipping) === String(f)) o.selected = true;
    shipSel.appendChild(o);
  });
  ship.appendChild(shipSel); form.appendChild(ship);

  form.appendChild(calcTaxGroup('order'));
  form.appendChild(calcResetBtn());

  return calcShell({
    label: 'ORDER TOTAL',
    sub: 'Items plus shipping and tax',
    lines: [
      { id: 'calcItemsLine', label: 'Items' },
      { id: 'calcShipLine', label: 'Shipping' }
    ],
    form: form
  });
}

/* ---------- render ---------- */
function renderCalc() {
  var pane = document.getElementById('calcPane');
  if (!pane) return;
  if (!DATA) return;

  // Only build when the tab or the data actually changed - keeps typed values
  // alive while the user is editing.
  var sig = CALC_TAB + '|' + (DATA.lastUpdated || '');
  if (pane.getAttribute('data-sig') === sig) return;
  pane.setAttribute('data-sig', sig);

  pane.innerHTML = '';
  if (CALC_TAB === 'change')      pane.appendChild(calcBodyChange());
  else if (CALC_TAB === 'upsell') pane.appendChild(calcBodyUpsell());
  else if (CALC_TAB === 'ret')    pane.appendChild(calcBodyReturn());
  else                            pane.appendChild(calcBodyOrder());

  var kindMap = { change: 'main', upsell: 'upsell', ret: 'return', order: 'return' };
  calcRenderRows('calcRows', { kind: kindMap[CALC_TAB], twoFields: CALC_TAB !== 'change' });

  document.querySelectorAll('.calc-tab').forEach(function (b) {
    b.classList.toggle('active', b.getAttribute('data-calc') === CALC_TAB);
  });

  var n = calcProducts(kindMap[CALC_TAB]).length;
  var sync = document.getElementById('calcSync');
  if (sync) sync.textContent = n + ' items priced from ProductList \u00b7 synced hourly';

  calcUpdateDisplayMeta();
  calcRecompute();
  calcBind(pane);
  calcBindTabs();
}

/** Reflect the chosen state / tax on the LCD header. */
function calcUpdateDisplayMeta() {
  var meta = document.querySelector('.calc-display-top .cd-state');
  if (!meta) return;
  var v = CALC_VALS[CALC_TAB];
  var bits = [];
  bits.push(v.state ? v.state.toUpperCase() : 'NO STATE');
  bits.push(v.tax === '' || v.tax === undefined ? '\u2014' : v.tax + '%');
  meta.textContent = bits.join('  \u00b7  ');
}

/* Tabs live outside #calcPane, so they get their own delegated listener. */
function calcBindTabs() {
  document.querySelectorAll('.calc-tab').forEach(function (b) {
    if (b.getAttribute('data-bound')) return;
    b.setAttribute('data-bound', '1');
    b.addEventListener('click', function () {
      CALC_TAB = b.getAttribute('data-calc');
      var pane = document.getElementById('calcPane');
      if (pane) pane.setAttribute('data-sig', '');
      renderCalc();
    });
  });
}

/* ---------- maths ---------- */
function calcRecompute() {
  var tax = calcNum(CALC_VALS[CALC_TAB].tax) / 100;
  var total = 0, items = 0, shipCost = 0, restock = 0;

  if (CALC_TAB === 'change') {
    var v = CALC_VALS.change;
    CALC_ROWS.change.forEach(function (r) {
      var p = calcPrice('main', r.item);
      if (p === null) return;
      total += calcNum(r.orig) - p + p * tax;
    });
    var sf = calcNum(v.sf);
    var sfPart = sf + sf * tax;
    total += sfPart;
    calcSet('calcTotal', calcMoney(total));
    calcSet('calcNewTotal', calcMoney(calcNum(v.orderTotal) - total));
    calcSet('calcSfLine', calcMoney(sfPart));
    calcUpdateDisplayMeta();
    return;
  }

  if (CALC_TAB === 'upsell') {
    var vu = CALC_VALS.upsell;
    CALC_ROWS.upsell.forEach(function (r) {
      var p = calcPrice('upsell', r.item);
      if (p === null) return;
      total += p + p * tax;
    });
    calcSet('calcTotal', calcMoney(total));
    calcSet('calcNewTotal', calcMoney(calcNum(vu.orderTotal) - total));
    calcUpdateDisplayMeta();
    return;
  }

  if (CALC_TAB === 'ret') {
    var vr = CALC_VALS.ret;
    CALC_ROWS.ret.forEach(function (r) {
      var p = calcPrice('return', r.item);
      if (p === null) return;
      items += p + p * tax;
    });
    var fee = calcNum(vr.shipping);
    shipCost = fee + fee * tax;
    restock = calcRestockPrice(vr.restock);
    total = calcNum(vr.orderTotal) - (items + shipCost + restock);
    calcSet('calcTotal', calcMoney(total));
    calcSet('calcItemsLine', calcMoney(items));
    calcSet('calcShipLine', calcMoney(shipCost));
    calcSet('calcRestockLine', calcMoney(restock));
    calcUpdateDisplayMeta();
    return;
  }

  // order total
  var vo = CALC_VALS.order;
  CALC_ROWS.order.forEach(function (r) {
    var p = calcPrice('return', r.item);
    if (p === null) return;
    items += p + p * tax;
  });
  var f2 = calcNum(vo.shipping);
  shipCost = f2 + f2 * tax;
  total = items + shipCost;
  calcSet('calcTotal', calcMoney(total));
  calcSet('calcItemsLine', calcMoney(items));
  calcSet('calcShipLine', calcMoney(shipCost));
  calcUpdateDisplayMeta();
}

/* ---------- events ---------- */
function calcBind(pane) {
  if (pane.getAttribute('data-bound')) return;
  pane.setAttribute('data-bound', '1');

  pane.addEventListener('click', function (e) {
    var t = e.target;
    if (!t) return;
    if (t.getAttribute && t.getAttribute('data-add')) {
      CALC_ROWS[CALC_TAB].push({});
      pane.setAttribute('data-sig', '');
      renderCalc();
      return;
    }
    if (t.getAttribute && t.getAttribute('data-del') !== null && t.getAttribute('data-del') !== undefined) {
      var i = Number(t.getAttribute('data-del'));
      if (CALC_ROWS[CALC_TAB].length > 1) CALC_ROWS[CALC_TAB].splice(i, 1);
      else CALC_ROWS[CALC_TAB] = [{}];
      pane.setAttribute('data-sig', '');
      renderCalc();
      return;
    }
    if (t.getAttribute && t.getAttribute('data-reset')) {
      CALC_VALS[CALC_TAB] = Object.assign({}, CALC_DEFAULTS[CALC_TAB]);
      CALC_ROWS[CALC_TAB] = [{}];
      pane.setAttribute('data-sig', '');
      renderCalc();
    }
  });

  var onChange = function (e) {
    var t = e.target;
    if (!t) return;
    var rowEl = t.closest ? t.closest('.calc-row') : null;
    var k = t.getAttribute && t.getAttribute('data-k');

    // the search picker owns the item value; ignore its keystrokes here
    if (rowEl && k === 'orig') {
      var idx = Number(rowEl.getAttribute('data-row'));
      if (CALC_ROWS[CALC_TAB][idx]) CALC_ROWS[CALC_TAB][idx].orig = t.value;
    } else if (t.id === 'calcState') {
      var vs = CALC_VALS[CALC_TAB];
      var opt = t.options[t.selectedIndex];
      var rate = opt && opt.getAttribute('data-rate') !== null ? Number(opt.getAttribute('data-rate')) : null;
      vs.state = t.value;
      vs.baseTax = undefined;
      if (t.value !== '' && rate !== null && isFinite(rate)) vs.tax = String(rate);
      else vs.tax = '';
      var ti = document.getElementById('calcTax');
      if (ti) ti.value = calcTaxText(vs.tax);
      calcApplyHa();
    } else if (t.id === 'calcHa') {
      CALC_VALS[CALC_TAB].ha = t.checked;
      calcApplyHa();
    } else if (t.id === 'calcSf') {
      CALC_VALS.change.sf = t.value;
    } else if (t.id === 'calcOrderTotal') {
      CALC_VALS[CALC_TAB].orderTotal = t.value;
    } else if (t.id === 'calcShip') {
      CALC_VALS[CALC_TAB].shipping = t.value;
    } else if (t.id === 'calcRestock') {
      CALC_VALS.ret.restock = t.value;
    }
    calcRecompute();
  };
  pane.addEventListener('input', onChange);
  pane.addEventListener('change', onChange);
}
