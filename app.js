/* ==========================================================
   TRADE TERMINAL DEMO — Telegram Mini App
   Principal FinTech Architect / Full-Stack
   ========================================================== */
'use strict';

// ========== TELEGRAM SDK ==========
const tg = window.Telegram?.WebApp;
if (tg) {
  tg.ready();
  tg.expand();
  try {
    tg.setHeaderColor('#0B0E11');
    tg.setBackgroundColor('#0B0E11');
  } catch (e) {}
}

// ========== USER PROFILE ==========
const tgUser = tg?.initDataUnsafe?.user;
const userId = tgUser?.id || 0;
const userName = tgUser
  ? `${tgUser.first_name || ''} ${tgUser.last_name || ''}`.trim() || 'Demo Trader'
  : 'Demo Trader';
const userUsername = tgUser?.username ? `@${tgUser.username}` : '@demo';
const userPhoto = tgUser?.photo_url || null;

function hashCode(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = ((h << 5) - h + str.charCodeAt(i)) | 0;
  return Math.abs(h);
}
const accountNumber = `BRK-${(hashCode(String(userId)) % 900000 + 100000)}-DEMO`;
const accountOpened = new Date(Date.now() - 90 * 864e5).toLocaleDateString('ru-RU');

// ========== INSTRUMENTS ==========
const INSTRUMENTS = {
  'BTC/USDT': { cat: 'crypto', base: 67000, vol: 0.008, lot: 0.0001, tick: 0.01, binance: 'btcusdt' },
  'ETH/USDT': { cat: 'crypto', base: 3450, vol: 0.009, lot: 0.0001, tick: 0.01, binance: 'ethusdt' },
  'SOL/USDT': { cat: 'crypto', base: 175, vol: 0.012, lot: 0.001, tick: 0.001, binance: 'solusdt' },
  'NVDA':     { cat: 'stocks', base: 125, vol: 0.018, lot: 1, tick: 0.01 },
  'AAPL':     { cat: 'stocks', base: 225, vol: 0.012, lot: 1, tick: 0.01 },
  'TSLA':     { cat: 'stocks', base: 250, vol: 0.025, lot: 1, tick: 0.01 },
  'SBER':     { cat: 'stocks', base: 280, vol: 0.015, lot: 1, tick: 0.01 },
  'GOLD':     { cat: 'fx', base: 2350, vol: 0.006, lot: 1, tick: 0.01 },
  'EUR/USD':  { cat: 'fx', base: 1.085, vol: 0.003, lot: 1000, tick: 0.0001 },
  'OIL':      { cat: 'fx', base: 78, vol: 0.015, lot: 1, tick: 0.01 },
};

// ========== STATE ==========
const DEFAULT_BALANCE = 10000;
let state = {
  balance: DEFAULT_BALANCE,
  positions: [],
  orders: [],
  history: [],
  equityCurve: [{ t: Date.now(), v: DEFAULT_BALANCE }],
  alerts: [],
  currentSymbol: 'BTC/USDT',
  currentTF: '1m',
  orderType: 'market',
  equityReturn: 0,
};

// ========== PERSISTENCE ==========
const STORAGE_KEY = `tma_terminal_${userId}`;
function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      balance: state.balance,
      positions: state.positions,
      orders: state.orders,
      history: state.history.slice(-200),
      equityCurve: state.equityCurve.slice(-500),
      alerts: state.alerts,
      equityReturn: state.equityReturn,
    }));
  } catch (e) { console.warn('save error', e); }
}
function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const d = JSON.parse(raw);
    state.balance = d.balance ?? DEFAULT_BALANCE;
    state.positions = d.positions || [];
    state.orders = d.orders || [];
    state.history = d.history || [];
    state.equityCurve = d.equityCurve || [{ t: Date.now(), v: state.balance }];
    state.alerts = d.alerts || [];
    state.equityReturn = d.equityReturn || 0;
  } catch (e) { console.warn('load error', e); }
}

// ========== PRICE ENGINE ==========
const prices = {};
const prevPrices = {};
const priceCandles = {}; // symbol -> array of {t,o,h,l,c,v}
const listeners = new Set();

function notify() { listeners.forEach(fn => fn()); }

// --- GBM Generator ---
function gbmPrice(sym) {
  const inst = INSTRUMENTS[sym];
  const last = prices[sym] ?? inst.base;
  const dt = 1 / 86400;
  const drift = 0.0002;
  const vol = inst.vol;
  const u1 = Math.random(), u2 = Math.random();
  const z = Math.sqrt(-2 * Math.log(u1 || 1e-9)) * Math.cos(2 * Math.PI * u2);
  let next = last * Math.exp((drift - vol * vol / 2) * dt + vol * Math.sqrt(dt) * z * 100);
  // clamp
  const min = inst.base * 0.5, max = inst.base * 1.5;
  next = Math.max(min, Math.min(max, next));
  return next;
}

// --- Seed historical candles ---
function seedCandles(sym, count = 300) {
  const inst = INSTRUMENTS[sym];
  const arr = [];
  let price = inst.base;
  const now = Date.now();
  const tfMs = tfToMs(state.currentTF);
  for (let i = count; i >= 0; i--) {
    const t = Math.floor((now - i * tfMs) / 1000);
    const o = price;
    const c = gbmPrice(sym) || o;
    const h = Math.max(o, c) * (1 + Math.random() * 0.002);
    const l = Math.min(o, c) * (1 - Math.random() * 0.002);
    const v = 100 + Math.random() * 900;
    arr.push({ time: t, open: o, high: h, low: l, close: c, volume: v });
    price = c;
  }
  priceCandles[sym] = arr;
  prices[sym] = arr[arr.length - 1].close;
  prevPrices[sym] = prices[sym];
}

function tfToMs(tf) {
  return { '1m': 60e3, '5m': 300e3, '15m': 900e3, '1h': 3600e3, '4h': 14400e3 }[tf] || 60e3;
}
function tfToSec(tf) {
  return { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400 }[tf] || 60;
}

// --- Update current candle for GBM symbols ---
function tickGBM() {
  for (const sym of Object.keys(INSTRUMENTS)) {
    if (INSTRUMENTS[sym].binance && wsConnected) continue;
    const inst = INSTRUMENTS[sym];
    const newPrice = gbmPrice(sym);
    prevPrices[sym] = prices[sym];
    prices[sym] = newPrice;
    // update current candle
    const arr = priceCandles[sym];
    if (!arr) { seedCandles(sym); continue; }
    const last = arr[arr.length - 1];
    const nowSec = Math.floor(Date.now() / 1000);
    const tfSec = tfToSec(state.currentTF);
    const bucket = Math.floor(nowSec / tfSec) * tfSec;
    if (bucket > last.time) {
      arr.push({ time: bucket, open: newPrice, high: newPrice, low: newPrice, close: newPrice, volume: Math.random() * 100 });
    } else {
      last.close = newPrice;
      last.high = Math.max(last.high, newPrice);
      last.low = Math.min(last.low, newPrice);
      last.volume += Math.random() * 5;
    }
    // trim
    if (arr.length > 500) arr.splice(0, arr.length - 500);
  }
  notify();
}

// ========== BINANCE WEBSOCKET ==========
let wsConnected = false;
let ws = null;
const binanceSymbols = ['btcusdt', 'ethusdt', 'solusdt'];

function connectBinance() {
  try {
    ws = new WebSocket('wss://stream.binance.com:9443/stream?streams=' + binanceSymbols.map(s => `${s}@ticker`).join('/'));
    ws.onopen = () => { wsConnected = true; };
    ws.onerror = () => { wsConnected = false; };
    ws.onclose = () => { wsConnected = false; };
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        const d = msg.data;
        if (!d || !d.s) return;
        const sym = Object.keys(INSTRUMENTS).find(k => INSTRUMENTS[k].binance === d.s.toLowerCase());
        if (!sym) return;
        const newPrice = parseFloat(d.c);
        if (!isFinite(newPrice)) return;
        prevPrices[sym] = prices[sym];
        prices[sym] = newPrice;
        // update candle
        const arr = priceCandles[sym];
        if (arr) {
          const last = arr[arr.length - 1];
          const nowSec = Math.floor(Date.now() / 1000);
          const tfSec = tfToSec(state.currentTF);
          const bucket = Math.floor(nowSec / tfSec) * tfSec;
          if (bucket > last.time) {
            arr.push({ time: bucket, open: newPrice, high: newPrice, low: newPrice, close: newPrice, volume: 0 });
          } else {
            last.close = newPrice;
            last.high = Math.max(last.high, newPrice);
            last.low = Math.min(last.low, newPrice);
          }
        }
        notify();
      } catch (e) {}
    };
  } catch (e) {
    wsConnected = false;
  }
}
connectBinance();

// ========== CHARTS ==========
let chart = null;
let candleSeries = null;
let volumeSeries = null;
let emaSeries = null;
let priceLines = {};
let equityChart = null;
let equitySeries = null;

function initChart() {
  const container = document.getElementById('chart');
  if (!container) return;
  chart = LightweightCharts.createChart(container, {
    layout: { background: { color: '#161A1E' }, textColor: '#848E9C' },
    grid: { vertLines: { color: '#2B3139' }, horzLines: { color: '#2B3139' } },
    rightPriceScale: { borderColor: '#2B3139' },
    timeScale: { borderColor: '#2B3139', timeVisible: true, secondsVisible: false },
    crosshair: { mode: LightweightCharts.CrosshairMode.Normal },
    handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
  });
  candleSeries = chart.addCandlestickSeries({
    upColor: '#0ECB81', downColor: '#F6465D',
    borderUpColor: '#0ECB81', borderDownColor: '#F6465D',
    wickUpColor: '#0ECB81', wickDownColor: '#F6465D',
  });
  volumeSeries = chart.addHistogramSeries({
    priceFormat: { type: 'volume' },
    priceScaleId: 'volume',
    color: '#2B3139',
  });
  chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.85, bottom: 0 } });
  volumeSeries.applyOptions({ visible: true });
  emaSeries = chart.addLineSeries({ color: '#FCD535', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
  emaSeries.applyOptions({ visible: false });

  // crosshair OHLC
  chart.subscribeCrosshairMove(param => {
    const el = document.getElementById('chart-ohlc');
    if (!el) return;
    if (!param.time || !param.seriesData) { el.classList.add('hidden'); return; }
    const cd = param.seriesData.get(candleSeries);
    if (!cd) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    el.innerHTML = `<span>O <span class="text-white">${fmt(cd.open)}</span></span> · <span>H <span class="text-white">${fmt(cd.high)}</span></span> · <span>L <span class="text-white">${fmt(cd.low)}</span></span> · <span>C <span class="text-white">${fmt(cd.close)}</span></span>`;
  });

  // timeframe buttons
  document.querySelectorAll('.tf-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tf-btn').forEach(b => b.classList.remove('tf-active'));
      btn.classList.add('tf-active');
      state.currentTF = btn.dataset.tf;
      seedCandles(state.currentSymbol);
      renderChart();
    });
  });
  document.getElementById('toggle-ema').addEventListener('click', (e) => {
    const visible = emaSeries.options().visible;
    emaSeries.applyOptions({ visible: !visible });
    e.currentTarget.classList.toggle('ind-active');
  });
  document.getElementById('toggle-vol').addEventListener('click', (e) => {
    const visible = volumeSeries.options().visible;
    volumeSeries.applyOptions({ visible: !visible });
    e.currentTarget.classList.toggle('ind-active');
  });
}

function calcEMA(data, period = 20) {
  const k = 2 / (period + 1);
  const out = [];
  let ema = null;
  for (const d of data) {
    if (ema === null) ema = d.close;
    else ema = d.close * k + ema * (1 - k);
    out.push({ time: d.time, value: ema });
  }
  return out;
}

function renderChart() {
  if (!candleSeries) return;
  const arr = priceCandles[state.currentSymbol] || [];
  const candles = arr.map(c => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close }));
  const vols = arr.map(c => ({ time: c.time, value: c.volume, color: c.close >= c.open ? 'rgba(14,203,129,0.35)' : 'rgba(246,70,93,0.35)' }));
  try {
    candleSeries.setData(candles);
    volumeSeries.setData(vols);
    if (emaSeries.options().visible) emaSeries.setData(calcEMA(arr, 20));
    chart.timeScale().fitContent();
  } catch (e) {}
  renderPriceLines();
}

function renderPriceLines() {
  if (!candleSeries) return;
  // clear old
  Object.values(priceLines).forEach(pl => { try { candleSeries.removePriceLine(pl); } catch (e) {} });
  priceLines = {};
  const sym = state.currentSymbol;
  const positions = state.positions.filter(p => p.symbol === sym);
  positions.forEach(p => {
    const pnl = unrealizedPnL(p);
    priceLines[`pos-${p.id}`] = candleSeries.createPriceLine({
      price: p.entry, color: p.side === 'long' ? '#0ECB81' : '#F6465D',
      lineWidth: 1, lineStyle: LightweightCharts.LineStyle.Solid,
      axisLabelVisible: true, title: `${p.side.toUpperCase()} ${fmt(pnl)}`,
    });
    if (p.tp) priceLines[`tp-${p.id}`] = candleSeries.createPriceLine({
      price: p.tp, color: '#0ECB81', lineWidth: 1, lineStyle: LightweightCharts.LineStyle.Dashed, title: 'TP',
    });
    if (p.sl) priceLines[`sl-${p.id}`] = candleSeries.createPriceLine({
      price: p.sl, color: '#F6465D', lineWidth: 1, lineStyle: LightweightCharts.LineStyle.Dashed, title: 'SL',
    });
  });
  state.orders.filter(o => o.symbol === sym && o.status === 'active').forEach(o => {
    priceLines[`ord-${o.id}`] = candleSeries.createPriceLine({
      price: o.price, color: '#FCD535', lineWidth: 1, lineStyle: LightweightCharts.LineStyle.Dotted,
      title: o.side === 'buy' ? 'BUY LIMIT' : 'SELL LIMIT',
    });
  });
  state.alerts.filter(a => a.symbol === sym).forEach(a => {
    priceLines[`alert-${a.id}`] = candleSeries.createPriceLine({
      price: a.price, color: '#8b5cf6', lineWidth: 1, lineStyle: LightweightCharts.LineStyle.Dotted, title: 'ALERT',
    });
  });
}

function initEquityChart() {
  const el = document.getElementById('equity-chart');
  if (!el) return;
  equityChart = LightweightCharts.createChart(el, {
    layout: { background: { color: '#161A1E' }, textColor: '#848E9C' },
    grid: { vertLines: { visible: false }, horzLines: { visible: false } },
    rightPriceScale: { borderColor: '#2B3139', visible: false },
    timeScale: { visible: false },
    crosshair: { mode: LightweightCharts.CrosshairMode.Hidden },
    handleScroll: false, handleScale: false,
  });
  equitySeries = equityChart.addAreaSeries({
    lineColor: '#0ECB81', topColor: 'rgba(14,203,129,0.3)', bottomColor: 'rgba(14,203,129,0)',
    lineWidth: 2, priceLineVisible: false, lastValueVisible: false,
  });
  renderEquityCurve();
}

function renderEquityCurve() {
  if (!equitySeries) return;
  const data = state.equityCurve.map(p => ({ time: Math.floor(p.t / 1000), value: p.v }));
  // ensure strictly ascending times
  const dedup = [];
  let lastT = 0;
  for (const d of data) {
    if (d.time <= lastT) d.time = lastT + 1;
    dedup.push(d);
    lastT = d.time;
  }
  try {
    equitySeries.setData(dedup);
    equityChart.timeScale().fitContent();
  } catch (e) {}
  // return %
  const first = dedup[0]?.value || DEFAULT_BALANCE;
  const last = dedup[dedup.length - 1]?.value || DEFAULT_BALANCE;
  const ret = ((last - first) / first) * 100;
  state.equityReturn = ret;
  const el = document.getElementById('equity-return');
  if (el) {
    el.textContent = `${ret >= 0 ? '+' : ''}${ret.toFixed(2)}%`;
    el.style.color = ret >= 0 ? '#0ECB81' : '#F6465D';
  }
}

// ========== MATH ==========
function fmt(n, digits = 2) {
  if (!isFinite(n)) return '0.00';
  return Number(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
function unrealizedPnL(pos) {
  const cur = prices[pos.symbol];
  if (!cur) return 0;
  if (pos.side === 'long') return (cur - pos.entry) * pos.qty;
  return (pos.entry - cur) * pos.qty;
}
function usedMargin() {
  return state.positions.reduce((s, p) => s + (p.entry * p.qty) / p.leverage, 0);
}
function equity() {
  return state.balance + state.positions.reduce((s, p) => s + unrealizedPnL(p), 0);
}
function freeMargin() {
  return equity() - usedMargin();
}
function marginLevel() {
  const um = usedMargin();
  if (um <= 0) return Infinity;
  return (equity() / um) * 100;
}
function liquidationPrice(pos) {
  // price where equity of this position hits 0: entry ∓ entry/leverage
  if (pos.side === 'long') return pos.entry * (1 - 1 / pos.leverage);
  return pos.entry * (1 + 1 / pos.leverage);
}
function commission(notional) { return notional * 0.0004; }

// ========== ORDER EXECUTION ==========
let posSeq = 1;
function openPosition(side, qty, price, leverage, tp, sl, orderType = 'market') {
  const sym = state.currentSymbol;
  const notional = price * qty;
  const fee = commission(notional);
  const margin = notional / leverage;

  if (margin + fee > freeMargin()) {
    toast('Недостаточно свободной маржи', 'error');
    return false;
  }

  const pos = {
    id: 'P' + Date.now() + (posSeq++),
    symbol: sym, side, qty, entry: price, leverage,
    tp: tp || null, sl: sl || null,
    openedAt: Date.now(),
  };

  state.balance -= fee;
  state.positions.push(pos);
  state.history.push({
    id: pos.id, type: 'open', symbol: sym, side, qty, price, fee, time: Date.now(),
  });

  if (tg?.HapticFeedback) tg.HapticFeedback.impactOccurred('medium');
  toast(`Открыта ${side.toUpperCase()} позиция ${sym} @ ${fmt(price)}`, 'success');
  saveState();
  renderAll();
  return true;
}

function closePosition(posId, price, reason = 'manual') {
  const idx = state.positions.findIndex(p => p.id === posId);
  if (idx < 0) return;
  const pos = state.positions[idx];
  const pnl = pos.side === 'long' ? (price - pos.entry) * pos.qty : (pos.entry - price) * pos.qty;
  const notional = price * pos.qty;
  const fee = commission(notional);
  state.balance += pnl - fee;
  state.history.push({
    id: pos.id, type: 'close', symbol: pos.symbol, side: pos.side,
    qty: pos.qty, entry: pos.entry, exit: price, pnl, fee,
    reason, time: Date.now(),
  });
  state.positions.splice(idx, 1);
  if (tg?.HapticFeedback) tg.HapticFeedback.notificationOccurred(pnl >= 0 ? 'success' : 'warning');
  toast(`Закрыта ${pos.side.toUpperCase()} ${pos.symbol} · PnL ${pnl >= 0 ? '+' : ''}$${fmt(pnl)}`, pnl >= 0 ? 'success' : 'error');
  saveState();
  renderAll();
}

function placeLimitOrder(side, qty, price, leverage, tp, sl) {
  const order = {
    id: 'O' + Date.now() + (posSeq++),
    symbol: state.currentSymbol, side, qty, price, leverage,
    tp: tp || null, sl: sl || null,
    status: 'active', createdAt: Date.now(),
  };
  state.orders.push(order);
  toast(`Лимит ${side === 'buy' ? 'BUY' : 'SELL'} ${order.symbol} @ ${fmt(price)}`, 'success');
  saveState();
  renderAll();
}

// ========== AUTOMATION LOOP ==========
function automationTick() {
  // check limit orders
  for (const o of [...state.orders]) {
    if (o.status !== 'active') continue;
    const p = prices[o.symbol];
    if (!p) continue;
    if (o.side === 'buy' && p <= o.price) {
      o.status = 'filled';
      const side = 'long';
      openPosition(side, o.qty, o.price, o.leverage, o.tp, o.sl, 'limit');
    } else if (o.side === 'sell' && p >= o.price) {
      o.status = 'filled';
      openPosition('short', o.qty, o.price, o.leverage, o.tp, o.sl, 'limit');
    }
  }

  // check TP/SL & liquidation
  for (const pos of [...state.positions]) {
    const p = prices[pos.symbol];
    if (!p) continue;
    // TP
    if (pos.tp) {
      if ((pos.side === 'long' && p >= pos.tp) || (pos.side === 'short' && p <= pos.tp)) {
        closePosition(pos.id, pos.tp, 'tp');
        continue;
      }
    }
    // SL
    if (pos.sl) {
      if ((pos.side === 'long' && p <= pos.sl) || (pos.side === 'short' && p >= pos.sl)) {
        closePosition(pos.id, pos.sl, 'sl');
        continue;
      }
    }
    // liquidation
    const liq = liquidationPrice(pos);
    if ((pos.side === 'long' && p <= liq) || (pos.side === 'short' && p >= liq)) {
      closePosition(pos.id, liq, 'liquidation');
    }
  }

  // global margin level liquidation (100%)
  if (state.positions.length > 0 && marginLevel() <= 100) {
    // close largest loser
    const sorted = [...state.positions].sort((a, b) => unrealizedPnL(a) - unrealizedPnL(b));
    if (sorted[0]) closePosition(sorted[0].id, prices[sorted[0].symbol], 'margin-call');
  }

  // check alerts
  for (const a of [...state.alerts]) {
    if (a.triggered) continue;
    const p = prices[a.symbol];
    if (!p) continue;
    if ((a.direction === 'above' && p >= a.price) || (a.direction === 'below' && p <= a.price)) {
      a.triggered = true;
      triggerAlert(a);
    }
  }

  // equity curve append every ~5s
  const now = Date.now();
  const lastPoint = state.equityCurve[state.equityCurve.length - 1];
  if (!lastPoint || now - lastPoint.t > 5000) {
    state.equityCurve.push({ t: now, v: equity() });
    if (state.equityCurve.length > 500) state.equityCurve.shift();
    renderEquityCurve();
  }
}

function triggerAlert(a) {
  toast(`🔔 ${a.symbol} достиг $${fmt(a.price)}`, 'success');
  if (tg?.HapticFeedback) tg.HapticFeedback.notificationOccurred('warning');
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator(); const gain = ctx.createGain();
    osc.connect(gain); gain.connect(ctx.destination);
    osc.frequency.value = 880; gain.gain.value = 0.08;
    osc.start(); osc.stop(ctx.currentTime + 0.15);
  } catch (e) {}
  saveState();
}

setInterval(tickGBM, 1000);
setInterval(automationTick, 500);
setInterval(() => { renderChart(); }, 2000);

// ========== RENDER: HEADER ==========
function renderHeader() {
  const sym = state.currentSymbol;
  const p = prices[sym] || 0;
  const prev = prevPrices[sym] || p;
  const changePct = prev ? ((p - prev) / prev) * 100 : 0;

  document.getElementById('symbol-name').textContent = sym;
  const priceEl = document.getElementById('symbol-price');
  priceEl.textContent = fmt(p, sym.includes('USD') && p < 2 ? 4 : 2);
  if (priceEl.textContent !== priceEl.dataset.prev) {
    priceEl.classList.remove('price-flash');
    void priceEl.offsetWidth;
    priceEl.classList.add('price-flash');
    priceEl.dataset.prev = priceEl.textContent;
  }
  const changeEl = document.getElementById('symbol-change');
  changeEl.textContent = `${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%`;
  changeEl.className = `text-xs font-mono tabular-nums ${changePct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`;

  document.getElementById('header-equity').textContent = `$${fmt(equity())}`;
  document.getElementById('header-free').textContent = `$${fmt(freeMargin())}`;
  const pnl = state.positions.reduce((s, p) => s + unrealizedPnL(p), 0);
  const pnlEl = document.getElementById('header-pnl');
  pnlEl.textContent = `${pnl >= 0 ? '+' : ''}$${fmt(pnl)}`;
  pnlEl.className = `font-mono text-xs tabular-nums ${pnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`;
}

// ========== RENDER: ORDERBOOK ==========
function renderOrderBook() {
  const sym = state.currentSymbol;
  const p = prices[sym] || 100;
  const inst = INSTRUMENTS[sym];
  const step = p * 0.0002;
  const spread = step * 2;
  document.getElementById('ob-spread').textContent = `Spread: ${fmt(spread, p < 2 ? 4 : 2)}`;

  const container = document.getElementById('orderbook');
  const rows = [];
  const maxQty = 10;
  // asks (descending)
  const asks = [];
  for (let i = 6; i >= 1; i--) {
    const price = p + step * i;
    const qty = (0.5 + Math.random() * 3).toFixed(2);
    asks.push({ price, qty });
  }
  for (const a of asks) {
    const pct = Math.min(100, (parseFloat(a.qty) / maxQty) * 100);
    rows.push(`<div class="ob-row" data-price="${a.price}" data-side="sell">
      <div class="ob-bar ask" style="width:${pct}%"></div>
      <span class="ob-price text-[#F6465D]">${fmt(a.price, p < 2 ? 4 : 2)}</span>
      <span class="ob-qty text-right">${a.qty}</span>
    </div>`);
  }
  // bid/ask center
  rows.push(`<div class="flex justify-between px-2 py-1 text-[10px] text-gray-500"><span>Ask</span><span>Qty</span></div>`);
  // bids
  const bids = [];
  for (let i = 1; i <= 6; i++) {
    const price = p - step * i;
    const qty = (0.5 + Math.random() * 3).toFixed(2);
    bids.push({ price, qty });
  }
  for (const b of bids) {
    const pct = Math.min(100, (parseFloat(b.qty) / maxQty) * 100);
    rows.push(`<div class="ob-row" data-price="${b.price}" data-side="buy">
      <div class="ob-bar bid" style="width:${pct}%"></div>
      <span class="ob-price text-[#0ECB81]">${fmt(b.price, p < 2 ? 4 : 2)}</span>
      <span class="ob-qty text-right">${b.qty}</span>
    </div>`);
  }
  container.innerHTML = rows.join('');
  container.querySelectorAll('.ob-row').forEach(row => {
    row.addEventListener('click', () => {
      const price = parseFloat(row.dataset.price);
      const side = row.dataset.side;
      switchOrderType('limit');
      document.getElementById('limit-price').value = price;
      recalcPrecalc(side === 'buy' ? 'long' : 'short');
      if (tg?.HapticFeedback) tg.HapticFeedback.selectionChanged();
    });
  });
}

// ========== RENDER: POSITIONS / ORDERS / HISTORY ==========
function renderPositions() {
  const el = document.getElementById('subtab-positions');
  document.getElementById('pos-count').textContent = state.positions.length;
  if (state.positions.length === 0) {
    el.innerHTML = `<div class="text-center text-xs text-gray-500 py-6">Нет открытых позиций</div>`;
    return;
  }
  el.innerHTML = state.positions.map(pos => {
    const pnl = unrealizedPnL(pos);
    const pnlPct = pos.entry ? (pnl / (pos.entry * pos.qty / pos.leverage)) * 100 : 0;
    const cur = prices[pos.symbol] || pos.entry;
    return `<div class="pos-card ${pos.side}">
      <div class="flex justify-between items-center mb-1">
        <div class="font-semibold text-xs">${pos.symbol} <span class="${pos.side === 'long' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}">${pos.side.toUpperCase()}</span> <span class="text-gray-500">${pos.leverage}x</span></div>
        <div class="font-mono tabular-nums ${pnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}">${pnl >= 0 ? '+' : ''}$${fmt(pnl)} (${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(1)}%)</div>
      </div>
      <div class="grid grid-cols-2 gap-1 text-[10px] text-gray-400">
        <div>Объем: <span class="text-white font-mono">${pos.qty}</span></div>
        <div>Вход: <span class="text-white font-mono">${fmt(pos.entry, 4)}</span></div>
        <div>Текущая: <span class="text-white font-mono">${fmt(cur, 4)}</span></div>
        <div>Ликвид.: <span class="text-[#F6465D] font-mono">${fmt(liquidationPrice(pos), 4)}</span></div>
        <div>Маржа: <span class="text-white font-mono">$${fmt(pos.entry * pos.qty / pos.leverage)}</span></div>
        <div>TP/SL: <span class="text-white font-mono">${pos.tp ? fmt(pos.tp) : '—'} / ${pos.sl ? fmt(pos.sl) : '—'}</span></div>
      </div>
      <div class="grid grid-cols-2 gap-1 mt-2">
        <button class="edit-tpsl bg-[#2B3139] hover:bg-[#353c45] rounded py-1.5 text-[10px]" data-id="${pos.id}">Изменить TP/SL</button>
        <button class="close-pos bg-[#F6465D]/20 hover:bg-[#F6465D]/30 text-[#F6465D] rounded py-1.5 text-[10px] font-semibold" data-id="${pos.id}">Закрыть</button>
      </div>
    </div>`;
  }).join('');
  el.querySelectorAll('.close-pos').forEach(b => b.addEventListener('click', () => {
    closePosition(b.dataset.id, prices[state.currentSymbol]);
  }));
  el.querySelectorAll('.edit-tpsl').forEach(b => b.addEventListener('click', () => {
    const pos = state.positions.find(p => p.id === b.dataset.id);
    if (!pos) return;
    document.getElementById('tpsl-pos-id').value = pos.id;
    document.getElementById('tpsl-tp').value = pos.tp || '';
    document.getElementById('tpsl-sl').value = pos.sl || '';
    openModal('modal-tpsl');
  }));
}

function renderOrders() {
  const el = document.getElementById('subtab-orders');
  const active = state.orders.filter(o => o.status === 'active');
  document.getElementById('ord-count').textContent = active.length;
  if (active.length === 0) {
    el.innerHTML = `<div class="text-center text-xs text-gray-500 py-6">Нет активных заявок</div>`;
    return;
  }
  el.innerHTML = active.map(o => `
    <div class="pos-card">
      <div class="flex justify-between items-center mb-1">
        <div class="font-semibold text-xs">${o.symbol} <span class="${o.side === 'buy' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}">${o.side.toUpperCase()} LIMIT</span></div>
        <div class="font-mono text-xs">${fmt(o.price, 4)}</div>
      </div>
      <div class="text-[10px] text-gray-400">Объем: ${o.qty} · Плечо: ${o.leverage}x</div>
      <button class="cancel-order w-full mt-2 bg-[#F6465D]/20 text-[#F6465D] rounded py-1.5 text-[10px] font-semibold" data-id="${o.id}">Отменить</button>
    </div>
  `).join('');
  el.querySelectorAll('.cancel-order').forEach(b => b.addEventListener('click', () => {
    const o = state.orders.find(x => x.id === b.dataset.id);
    if (o) o.status = 'cancelled';
    toast('Заявка отменена');
    saveState(); renderAll();
  }));
}

function renderHistory() {
  const el = document.getElementById('subtab-history');
  const hist = [...state.history].reverse().slice(0, 50);
  if (hist.length === 0) {
    el.innerHTML = `<div class="text-center text-xs text-gray-500 py-6">История пуста</div>`;
    return;
  }
  el.innerHTML = hist.map(h => {
    if (h.type === 'open') {
      return `<div class="pos-card text-[10px]">
        <div class="flex justify-between"><span class="font-semibold">${h.symbol} <span class="${h.side === 'long' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}">${h.side.toUpperCase()}</span></span><span class="text-gray-500">${new Date(h.time).toLocaleTimeString('ru-RU')}</span></div>
        <div class="text-gray-400">Открытие @ ${fmt(h.price, 4)} · ${h.qty} · Fee $${fmt(h.fee, 4)}</div>
      </div>`;
    }
    const pnl = h.pnl || 0;
    return `<div class="pos-card text-[10px]">
      <div class="flex justify-between"><span class="font-semibold">${h.symbol} <span class="text-gray-500">${h.reason || 'close'}</span></span><span class="${pnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'} font-mono">${pnl >= 0 ? '+' : ''}$${fmt(pnl)}</span></div>
      <div class="text-gray-400">${fmt(h.entry, 4)} → ${fmt(h.exit, 4)} · ${h.qty} · Fee $${fmt(h.fee, 4)}</div>
    </div>`;
  }).join('');
}

// ========== RENDER: CAPITAL BAR ==========
function renderCapital() {
  const eq = equity();
  const um = usedMargin();
  const fm = freeMargin();
  const total = Math.max(eq, 1);
  const freePct = Math.min(100, (fm / total) * 100);
  const bar = document.getElementById('margin-bar');
  const ml = marginLevel();
  let color = '#0ECB81';
  if (ml < 120) color = '#F6465D';
  else if (ml < 200) color = '#FCD535';
  bar.style.width = `${Math.max(0, freePct)}%`;
  bar.style.background = color;

  document.getElementById('cap-free').textContent = `Free: $${fmt(fm)}`;
  document.getElementById('cap-used').textContent = `Used: $${fmt(um)}`;
  const mlEl = document.getElementById('margin-level-text');
  mlEl.textContent = `Margin Level: ${isFinite(ml) ? ml.toFixed(0) + '%' : '—'}`;
  mlEl.style.color = isFinite(ml) ? color : '#848E9C';
}

// ========== RENDER: ALL ==========
function renderAll() {
  renderHeader();
  renderOrderBook();
  renderPositions();
  renderOrders();
  renderHistory();
  renderCapital();
  renderPriceLines();
}

// ========== ORDER TICKET ==========
function switchOrderType(t) {
  state.orderType = t;
  document.getElementById('otype-market').classList.toggle('otype-active', t === 'market');
  document.getElementById('otype-limit').classList.toggle('otype-active', t === 'limit');
  document.getElementById('limit-price-row').classList.toggle('hidden', t !== 'limit');
}
document.getElementById('otype-market').addEventListener('click', () => switchOrderType('market'));
document.getElementById('otype-limit').addEventListener('click', () => switchOrderType('limit'));

let pendingSide = 'long';
document.getElementById('leverage').addEventListener('input', (e) => {
  document.getElementById('leverage-val').textContent = e.target.value + 'x';
  recalcPrecalc(pendingSide);
});
['amount-usd', 'amount-qty', 'limit-price', 'tp-input', 'sl-input'].forEach(id => {
  document.getElementById(id).addEventListener('input', () => recalcPrecalc(pendingSide));
});
document.querySelectorAll('.qty-btn').forEach(b => {
  b.addEventListener('click', () => {
    const pct = parseInt(b.dataset.pct) / 100;
    const p = prices[state.currentSymbol];
    const lev = parseInt(document.getElementById('leverage').value);
    const fm = freeMargin();
    const budget = fm * pct;
    const qty = (budget * lev) / p;
    document.getElementById('amount-qty').value = qty.toFixed(4);
    document.getElementById('amount-usd').value = (qty * p).toFixed(2);
    recalcPrecalc(pendingSide);
  });
});

function recalcPrecalc(side) {
  if (side) pendingSide = side;
  const p = parseFloat(document.getElementById('limit-price').value) || prices[state.currentSymbol] || 0;
  let qty = parseFloat(document.getElementById('amount-qty').value) || 0;
  const usd = parseFloat(document.getElementById('amount-usd').value) || 0;
  if (!qty && usd && p) qty = usd / p;
  const lev = parseInt(document.getElementById('leverage').value) || 1;
  const notional = p * qty;
  const margin = notional / lev;
  const fee = commission(notional);
  let liq = 0;
  if (side === 'long') liq = p * (1 - 1 / lev);
  else liq = p * (1 + 1 / lev);
  document.getElementById('precalc-margin').textContent = `$${fmt(margin)}`;
  document.getElementById('precalc-fee').textContent = `$${fmt(fee, 4)}`;
  document.getElementById('precalc-liq').textContent = qty > 0 ? fmt(liq, 4) : '0.00';
}

document.getElementById('btn-buy').addEventListener('click', () => executeOrder('long'));
document.getElementById('btn-sell').addEventListener('click', () => executeOrder('short'));

function executeOrder(side) {
  const p = prices[state.currentSymbol];
  let price = p;
  if (state.orderType === 'limit') price = parseFloat(document.getElementById('limit-price').value);
  if (!price || !isFinite(price)) { toast('Укажите цену', 'error'); return; }
  let qty = parseFloat(document.getElementById('amount-qty').value);
  const usd = parseFloat(document.getElementById('amount-usd').value);
  if (!qty && usd) qty = usd / price;
  if (!qty || !isFinite(qty) || qty <= 0) { toast('Укажите количество', 'error'); return; }
  const lev = parseInt(document.getElementById('leverage').value);
  const tp = parseFloat(document.getElementById('tp-input').value) || null;
  const sl = parseFloat(document.getElementById('sl-input').value) || null;

  if (state.orderType === 'market') {
    openPosition(side, qty, price, lev, tp, sl, 'market');
  } else {
    placeLimitOrder(side === 'long' ? 'buy' : 'sell', qty, price, lev, tp, sl);
  }
  // reset
  document.getElementById('amount-usd').value = '';
  document.getElementById('amount-qty').value = '';
  document.getElementById('tp-input').value = '';
  document.getElementById('sl-input').value = '';
  recalcPrecalc(side);
}

// ========== SYMBOL PICKER ==========
function openModal(id) { document.getElementById(id).classList.remove('hidden'); }
function closeModal(id) { document.getElementById(id).classList.add('hidden'); }
document.querySelectorAll('.close-modal').forEach(b => {
  b.addEventListener('click', () => {
    b.closest('.modal').classList.add('hidden');
  });
});
document.querySelectorAll('.modal').forEach(m => {
  m.addEventListener('click', (e) => { if (e.target === m) m.classList.add('hidden'); });
});

let symbolCat = 'all';
let symbolSearch = '';
function renderSymbolList() {
  const list = document.getElementById('symbol-list');
  const entries = Object.entries(INSTRUMENTS).filter(([sym, inst]) => {
    if (symbolCat !== 'all' && inst.cat !== symbolCat) return false;
    if (symbolSearch && !sym.toLowerCase().includes(symbolSearch.toLowerCase())) return false;
    return true;
  });
  list.innerHTML = entries.map(([sym, inst]) => {
    const p = prices[sym] || inst.base;
    return `<div class="symbol-item ${sym === state.currentSymbol ? 'active' : ''}" data-sym="${sym}">
      <span>${sym}</span>
      <span class="font-mono text-xs">${fmt(p, p < 2 ? 4 : 2)}</span>
    </div>`;
  }).join('');
  list.querySelectorAll('.symbol-item').forEach(item => {
    item.addEventListener('click', () => {
      state.currentSymbol = item.dataset.sym;
      seedCandles(state.currentSymbol);
      renderChart();
      renderAll();
      closeModal('modal-symbol');
    });
  });
}
document.getElementById('symbol-btn').addEventListener('click', () => {
  renderSymbolList();
  openModal('modal-symbol');
});
document.getElementById('symbol-search').addEventListener('input', (e) => { symbolSearch = e.target.value; renderSymbolList(); });
document.querySelectorAll('.cat-btn').forEach(b => {
  b.addEventListener('click', () => {
    document.querySelectorAll('.cat-btn').forEach(x => x.classList.remove('cat-active'));
    b.classList.add('cat-active');
    symbolCat = b.dataset.cat;
    renderSymbolList();
  });
});

// ========== ALERTS ==========
document.getElementById('btn-alert').addEventListener('click', () => {
  document.getElementById('alert-symbol').textContent = state.currentSymbol;
  document.getElementById('alert-price').value = '';
  openModal('modal-alert');
});
document.getElementById('btn-alert-save').addEventListener('click', () => {
  const price = parseFloat(document.getElementById('alert-price').value);
  if (!price) { toast('Укажите цену', 'error'); return; }
  const cur = prices[state.currentSymbol];
  state.alerts.push({
    id: 'A' + Date.now(),
    symbol: state.currentSymbol,
    price,
    direction: price > cur ? 'above' : 'below',
    triggered: false,
  });
  closeModal('modal-alert');
  toast(`Алерт на ${state.currentSymbol} @ ${fmt(price)} установлен`, 'success');
  saveState();
  renderPriceLines();
});

// ========== SPEC ==========
document.getElementById('btn-spec').addEventListener('click', () => {
  const sym = state.currentSymbol;
  const inst = INSTRUMENTS[sym];
  document.getElementById('spec-content').innerHTML = `
    <div class="flex justify-between"><span class="text-gray-400">Инструмент</span><span class="font-semibold">${sym}</span></div>
    <div class="flex justify-between"><span class="text-gray-400">Размер лота</span><span class="font-mono">${inst.lot}</span></div>
    <div class="flex justify-between"><span class="text-gray-400">Шаг цены</span><span class="font-mono">${inst.tick}</span></div>
    <div class="flex justify-between"><span class="text-gray-400">Комиссия</span><span class="font-mono">0.04%</span></div>
    <div class="flex justify-between"><span class="text-gray-400">Макс. плечо</span><span class="font-mono">20x</span></div>
    <div class="flex justify-between"><span class="text-gray-400">Часы торгов</span><span class="font-mono">24/7</span></div>
    <div class="flex justify-between"><span class="text-gray-400">Статус биржи</span><span class="text-[#0ECB81] flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-[#0ECB81] animate-pulse"></span>Торги идут • Online</span></div>
  `;
  openModal('modal-spec');
});

// ========== PROFILE ==========
function renderProfile() {
  document.getElementById('user-name').textContent = userName;
  document.getElementById('user-username').textContent = userUsername;
  document.getElementById('account-number').textContent = `${accountNumber} · открыт ${accountOpened}`;
  const av = document.getElementById('user-avatar');
  if (userPhoto) {
    av.innerHTML = `<img src="${userPhoto}" alt="" class="w-full h-full object-cover" />`;
    av.classList.remove('text-[#0ECB81]');
  } else {
    const initials = userName.split(' ').map(s => s[0]).join('').slice(0, 2).toUpperCase();
    av.textContent = initials;
  }
}

document.getElementById('btn-support').addEventListener('click', () => {
  // ЗАМЕНИТЕ ССЫЛКУ НА ВАШ БОТ/КАНАЛ ПОДДЕРЖКИ
  if (tg) tg.openTelegramLink('https://t.me/telegram');
  else window.open('https://t.me/telegram', '_blank');
});
document.getElementById('btn-diagnostics').addEventListener('click', async () => {
  const diag = `Account: ${accountNumber}\nUser: ${userId} (${userName})\nBalance: $${fmt(state.balance)}\nEquity: $${fmt(equity())}\nMargin Level: ${isFinite(marginLevel()) ? marginLevel().toFixed(2) : '—'}%\nPositions: ${state.positions.length}\nOrders: ${state.orders.filter(o => o.status === 'active').length}\nWS Connected: ${wsConnected}\nTime: ${new Date().toISOString()}`;
  try {
    await navigator.clipboard.writeText(diag);
    toast('Диагностика скопирована', 'success');
  } catch (e) { toast('Не удалось скопировать', 'error'); }
});

document.getElementById('btn-reset').addEventListener('click', () => openModal('modal-reset'));
document.getElementById('btn-reset-confirm').addEventListener('click', () => {
  state.balance = DEFAULT_BALANCE;
  state.positions = [];
  state.orders = [];
  state.history = [];
  state.equityCurve = [{ t: Date.now(), v: DEFAULT_BALANCE }];
  state.alerts = [];
  saveState();
  renderAll();
  renderEquityCurve();
  closeModal('modal-reset');
  toast('Демо-счет сброшен до $10,000', 'success');
});

document.getElementById('btn-tpsl-save').addEventListener('click', () => {
  const id = document.getElementById('tpsl-pos-id').value;
  const pos = state.positions.find(p => p.id === id);
  if (!pos) return;
  pos.tp = parseFloat(document.getElementById('tpsl-tp').value) || null;
  pos.sl = parseFloat(document.getElementById('tpsl-sl').value) || null;
  saveState(); renderAll();
  closeModal('modal-tpsl');
  toast('TP/SL обновлены', 'success');
});

// ========== NAV ==========
function switchTab(tab) {
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.add('hidden'));
  document.getElementById(`tab-${tab}`).classList.remove('hidden');
  document.querySelectorAll('.nav-btn').forEach(b => {
    b.classList.toggle('nav-active', b.dataset.tab === tab);
  });
  if (tab === 'portfolio') {
    setTimeout(() => { if (equityChart) equityChart.resize(equityChart.options().width, 120); renderEquityCurve(); }, 50);
  }
  if (tab === 'terminal') {
    setTimeout(() => { if (chart) chart.resize(chart.options().width, 280); renderChart(); }, 50);
  }
  if (tg?.HapticFeedback) tg.HapticFeedback.selectionChanged();
}
document.querySelectorAll('.nav-btn').forEach(b => {
  b.addEventListener('click', () => switchTab(b.dataset.tab));
});

// subtabs
document.querySelectorAll('.subtab-btn').forEach(b => {
  b.addEventListener('click', () => {
    document.querySelectorAll('.subtab-btn').forEach(x => x.classList.remove('subtab-active'));
    b.classList.add('subtab-active');
    document.querySelectorAll('.subtab-panel').forEach(p => p.classList.add('hidden'));
    document.getElementById(`subtab-${b.dataset.subtab}`).classList.remove('hidden');
  });
});

// ========== TOAST ==========
function toast(text, type = '') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = text;
  container.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity 0.3s';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 300);
  }, 2500);
}

// ========== HOOK: Telegram Bot Notifications ==========
/**
 * Опциональный хук для отправки уведомлений о сделках в Telegram.
 * Раскомментируйте и замените BOT_TOKEN + CHAT_ID / либо проксируйте через свой бэкенд.
 *
 * ВАЖНО: не храните BOT_TOKEN в клиентском коде в продакшене —
 * делайте запрос к своему бэкенду, который уже обращается к Bot API.
 */
async function sendTelegramNotification(text) {
  // const BOT_TOKEN = 'YOUR_BOT_TOKEN';
  // const CHAT_ID = userId; // tg user id
  // await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
  //   method: 'POST',
  //   headers: { 'Content-Type': 'application/json' },
  //   body: JSON.stringify({ chat_id: CHAT_ID, text }),
  // });
  console.log('[tg-notify]', text);
}

// ========== INIT ==========
function init() {
  loadState();
  // seed all candles
  for (const sym of Object.keys(INSTRUMENTS)) seedCandles(sym);

  initChart();
  initEquityChart();
  renderProfile();
  renderChart();
  renderAll();
  recalcPrecalc('long');
}

// wait for chart lib to be available
window.addEventListener('load', () => {
  if (typeof LightweightCharts !== 'undefined') init();
  else {
    const check = setInterval(() => {
      if (typeof LightweightCharts !== 'undefined') { clearInterval(check); init(); }
    }, 100);
  }
});

// resize
window.addEventListener('resize', () => {
  if (chart) chart.resize(chart.options().width, 280);
  if (equityChart) equityChart.resize(equityChart.options().width, 120);
});
