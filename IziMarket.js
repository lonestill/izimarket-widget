// @version 1.4.0
// IziMarket — виджет статистики магазина для Scriptable.
// Оформление повторяет дизайн-систему izi.market: тёмные панели,
// мягкие скругления, тонкие hairline-границы и зелёный акцент.

const VERSION = "1.4.0";
const GITHUB_REPO = "lonestill/izimarket-widget";
const GITHUB_FILE = "IziMarket.js";
const API = "https://api.izi.market/api/public/v1";
const KEY_ID = "izimarket_api_key";
const UPDATE_CHECK_HOURS = 6;

const fm = FileManager.local();
const stateFile = fm.joinPath(fm.documentsDirectory(), "izimarket_state.json");
const cacheFile = fm.joinPath(fm.documentsDirectory(), "izimarket_cache.json");
const backupFile = fm.joinPath(fm.documentsDirectory(), "izimarket_backup.js");

/* ---------- токены izi.market ---------- */
const BG = new Color("#141414");             // --bg
const PANEL = new Color("#1e1e20");          // --panel
const PANEL_3 = new Color("#2c2c2e");        // --panel-3
const CARD_LINE = new Color("#f5f5f5", 0.04);// граница карточки
const LINE = new Color("#f5f5f5", 0.08);     // --line / разделители
const WHITE = new Color("#f5f5f5");          // --text
const TEXT = new Color("#d6d6d6");           // --text-2
const MUTED = new Color("#9c9c9f");          // --muted
const MUTED_STILL = new Color("#515153");    // --muted-still
const GREEN = new Color("#00ba78");          // --green
const YELLOW = new Color("#ffc628");         // --yellow
const RED = new Color("#ea4c4c");            // --red

const GREEN_HEX = "#00ba78";
const RED_HEX = "#ea4c4c";

// градиент столбцов графика (как в Chart.tsx на сайте)
const BAR_TOP = "#2ee6a0";
const BAR_BOTTOM = "#0a8f5e";
const BAR_EMPTY_TOP = "#2a2a30";
const BAR_EMPTY_BOTTOM = "#202024";

const PERIODS = {
  "1d": { label: "Сегодня", days: 0 },
  "7d": { label: "7 дней", days: 6 },
  "30d": { label: "30 дней", days: 29 }
};

const REFRESH_OPTIONS = [5, 15, 30, 60];
const DEFAULT_SETTINGS = {
  decimals: true,
  privacy: false,
  refreshMin: 15,
  githubRepo: GITHUB_REPO
};

/* ---------- утилиты ---------- */
const read = (p, def) => {
  if (!fm.fileExists(p)) return def;
  try { return JSON.parse(fm.readString(p)); } catch { return def; }
};
const write = (p, v) => fm.writeString(p, JSON.stringify(v));
const removeCache = () => { if (fm.fileExists(cacheFile)) fm.remove(cacheFile); };
const hasPeriod = k => Object.prototype.hasOwnProperty.call(PERIODS, k);

const plural = (n, one, few, many) => {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
};

const fmtNum = n => {
  try { return Number(n).toLocaleString("ru-RU"); }
  catch { return String(n); }
};

const daysAgoYmd = days => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const z = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
};

const shortDate = ymd => {
  const p = String(ymd || "").slice(0, 10).split("-");
  return p.length === 3 ? `${p[2]}.${p[1]}` : String(ymd || "");
};

const compareVersions = (a, b) => {
  const parse = v => String(v).trim().replace(/^v/i, "").split(".").map(p => parseInt(p, 10) || 0);
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] || 0) - (y[i] || 0);
    if (diff) return diff > 0 ? 1 : -1;
  }
  return 0;
};

const isNewer = (remote, local) => compareVersions(remote, local) > 0;

const parseVersion = code => {
  const s = String(code || "");
  const m = s.match(/@version\s+v?([0-9]+(?:\.[0-9]+){0,2})/) ||
    s.match(/VERSION\s*=\s*"v?([0-9]+(?:\.[0-9]+){0,2})"/);
  return m ? m[1] : null;
};

const scriptUrl = () => {
  try { return String(URLScheme.forRunningScript()); }
  catch { return "https://izi.market"; }
};

let actionsCache = null;
function supportsActions() {
  if (actionsCache != null) return actionsCache;
  try {
    actionsCache = parseInt(Device.systemVersion(), 10) >= 17 &&
      typeof new ListWidget().addStack().setAction === "function";
  } catch { actionsCache = false; }
  return actionsCache;
}

/* ---------- авторизация и API ---------- */
class AuthError extends Error {}

async function askToken(msg) {
  const a = new Alert();
  a.title = "IziMarket API";
  a.message = msg || "izi.market → Настройки → API\nПрава: balance:read, analytics:read";
  a.addSecureTextField("izp_...");
  a.addAction("Сохранить");
  a.addCancelAction("Отмена");
  if (await a.presentAlert() === -1) {
    const err = new Error("Ключ не задан");
    err.cancelled = true;
    throw err;
  }

  const key = a.textFieldValue(0).trim();
  if (!key.startsWith("izp_")) throw new Error("Нужен ключ вида izp_...");
  Keychain.set(KEY_ID, key);
  removeCache();
  return key;
}

async function getToken() {
  if (Keychain.contains(KEY_ID)) return Keychain.get(KEY_ID);
  if (!config.runsInApp) throw new AuthError("Открой скрипт в Scriptable и введи ключ");
  return askToken();
}

async function apiGet(path, token) {
  const req = new Request(`${API}${path}`);
  req.timeoutInterval = 20;
  req.headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    "Accept-Language": "ru",
    "User-Agent": "IziMarket-Scriptable"
  };

  let raw;
  try { raw = await req.loadString(); }
  catch { throw new Error("Нет связи с izi.market"); }

  const status = req.response?.statusCode ?? 0;
  let res = null;
  try { res = JSON.parse(raw); } catch {}

  const code = res?.data?.code || res?.code;
  const message = res?.data?.message || res?.message;

  if (status === 429 || code === "rate_limited" || code === "rate_limited_local") {
    throw new Error("Лимит запросов API — попробуй позже");
  }

  if (
    code === "api_key_missing" ||
    code === "public_api_key_invalid" ||
    code === "api_key_invalid" ||
    (status === 401 && code !== "api_key_format")
  ) {
    Keychain.remove(KEY_ID);
    removeCache();
    throw new AuthError(
      code === "api_key_missing"
        ? "Ключ не задан — открой скрипт в Scriptable"
        : "Ключ недействителен — введи новый в приложении"
    );
  }

  if (status === 403) {
    throw new Error("Недостаточно прав у ключа — нужны balance:read и analytics:read");
  }

  if (!res) {
    throw new Error(status >= 500 ? "izi.market временно недоступен" : "Некорректный ответ API");
  }

  if (res.status) return res.data;

  throw new Error(message || code || "Ошибка API");
}

function pack(ana, ts) {
  const c = ana.current || {};
  const p = ana.previous || {};
  return {
    ts,
    earned: c.earned?.amount_minor ?? 0,
    turnover: c.turnover?.amount_minor ?? 0,
    sales: c.sales ?? 0,
    avgCheck: c.average_check?.amount_minor ?? null,
    prevEarned: p.earned?.amount_minor ?? 0,
    prevSales: p.sales ?? 0,
    top: (ana.top_products?.length ? ana.top_products : ana.top) || [],
    days: ana.days || []
  };
}

async function load(token, periodKey, allPeriods = true, force = false) {
  const TTL = 25000;
  const now = Date.now();
  const cached = read(cacheFile, null);
  const needKeys = allPeriods ? Object.keys(PERIODS) : [periodKey];

  const isFresh = cached
    && now - (cached.ts || 0) < TTL
    && needKeys.every(k => cached.periods?.[k] && now - (cached.periods[k].ts || 0) < TTL);
  if (!force && isFresh) return cached;

  const to = daysAgoYmd(0);
  const q = d => `/analytics?from=${daysAgoYmd(d)}&to=${to}&metrics=earned,sales,average_check,turnover`;
  const fetchKeys = force
    ? needKeys
    : needKeys.filter(k => !cached?.periods?.[k] || now - (cached.periods[k].ts || 0) >= TTL);

  try {
    const results = await Promise.allSettled([
      apiGet("/balance", token),
      ...fetchKeys.map(k => apiGet(q(PERIODS[k].days), token))
    ]);

    const auth = results.find(r => r.status === "rejected" && r.reason instanceof AuthError);
    if (auth) throw auth.reason;

    const bal = results[0].status === "fulfilled" ? results[0].value : null;
    const periods = { ...(cached?.periods || {}) };
    fetchKeys.forEach((k, idx) => {
      const r = results[idx + 1];
      if (r.status === "fulfilled") periods[k] = pack(r.value, now);
    });

    if (!periods[periodKey]) {
      const first = results.find(r => r.status === "rejected");
      throw first ? first.reason : new Error("Ошибка API");
    }

    const available = bal
      ? (bal.available?.amount_minor ?? 0)
      : (cached?.available ?? null);
    const held = bal
      ? (bal.held?.amount_minor ?? 0)
      : (cached?.held ?? null);
    const total = bal
      ? (bal.balance?.amount_minor ?? (available ?? 0) + (held ?? 0))
      : (cached?.total ?? null);

    const next = { ts: now, available, held, total, periods };
    write(cacheFile, next);
    return next;
  } catch (e) {
    if (e instanceof AuthError) throw e;
    if (cached?.periods?.[periodKey]) return cached;
    throw e;
  }
}

/* ---------- форматирование ---------- */
function formatRub(m, settings) {
  if (m == null || Number.isNaN(Number(m))) return "—";
  if (settings?.privacy) return "•••\u00A0₽";
  const hasKopecks = Math.round(Number(m)) % 100 !== 0;
  const digits = settings?.decimals && hasKopecks ? 2 : 0;
  const v = Number(m) / 100;
  let s;
  try {
    s = v.toLocaleString("ru-RU", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    });
  } catch {
    s = v.toFixed(digits).replace(".", ",");
  }
  return s.replace(/\s/g, "\u00A0") + "\u00A0₽";
}

function compactRub(m, settings) {
  if (m == null || Number.isNaN(Number(m))) return "—";
  if (settings?.privacy) return "•••\u00A0₽";
  const v = Number(m) / 100;
  const abs = Math.abs(v);
  const nf = (n, digits = 0) => {
    try { return n.toLocaleString("ru-RU", { maximumFractionDigits: digits }); }
    catch { return n.toFixed(digits).replace(".", ","); }
  };
  if (abs >= 1e6) return `${nf(v / 1e6, 2)} млн\u00A0₽`;
  if (abs >= 1e4) return `${nf(v / 1e3, 0)} тыс.\u00A0₽`;
  return formatRub(m, settings);
}

/* ---------- рисование графика ---------- */
const hexToRgb = hex => {
  const s = hex.replace("#", "");
  return [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16));
};

const makePalette = (a, b, steps = 40) => {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  const out = [];
  for (let i = 0; i < steps; i++) {
    const t = steps === 1 ? 0 : i / (steps - 1);
    const rgb = A.map((v, k) => Math.round(v + (B[k] - v) * t));
    out.push(new Color(`#${rgb.map(v => v.toString(16).padStart(2, "0")).join("")}`));
  }
  return out;
};

const FILL_PALETTE = makePalette(BAR_TOP, BAR_BOTTOM);
const EMPTY_PALETTE = makePalette(BAR_EMPTY_TOP, BAR_EMPTY_BOTTOM);

function drawGradientBar(ctx, x, y, w, h, radius, palette) {
  const steps = palette.length;
  const sh = h / steps;
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));

  for (let i = 0; i < steps; i++) {
    const top = i * sh;
    const bottom = h - (i + 1) * sh;
    const dist = Math.min(top, bottom);
    let inset = 0;
    if (r > 0 && dist < r) {
      inset = r - Math.sqrt(Math.max(0, r * r - (r - dist) * (r - dist)));
    }
    ctx.setFillColor(palette[i]);
    ctx.fillRect(new Rect(x + inset, y + top, Math.max(0.5, w - inset * 2), sh + 0.4));
  }
}

function chartImage(days, width, height) {
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;

  // сетка как на сайте: тонкие горизонтальные линии 25/50/75/100 %
  ctx.setFillColor(new Color("#ffffff", 0.06));
  const pad = 2;
  for (const t of [0.25, 0.5, 0.75, 1]) {
    const y = height - t * (height - 6);
    for (let x = pad; x < width - pad; x += 7) {
      ctx.fillRect(new Rect(x, y, 3, 1));
    }
  }

  if (!days || !days.length) return ctx.getImage();

  const vals = days.map(d => Math.max(0, d?.earned?.amount_minor ?? 0));
  const max = Math.max(...vals, 1);
  const n = days.length;
  const gap = n > 24 ? 3 : n > 14 ? 5 : 8;
  const bw = Math.min(n === 1 ? 56 : 96, Math.max(2, (width - pad * 2 - gap * (n - 1)) / n));
  const total = bw * n + gap * (n - 1);
  const offset = (width - total) / 2;
  const area = height - 6;

  vals.forEach((v, i) => {
    const bh = v > 0 ? Math.max(4, (v / max) * area) : 2.5;
    const x = offset + i * (bw + gap);
    const y = height - bh;
    const r = Math.min(3.5, bw / 2);
    drawGradientBar(ctx, x, y, bw, bh, r, v > 0 ? FILL_PALETTE : EMPTY_PALETTE);
  });

  return ctx.getImage();
}

/* ---------- виджет: примитивы ---------- */
function card(parent, padding = 12) {
  const s = parent.addStack();
  s.layoutVertically();
  s.backgroundColor = PANEL;
  s.borderWidth = 1;
  s.borderColor = CARD_LINE;
  s.cornerRadius = 18;
  s.setPadding(padding, padding, padding, padding);
  return s;
}

function brandMark(parent, size = 13) {
  const s = parent.addStack();
  s.centerAlignContent();
  s.spacing = 5;

  const dot = s.addStack();
  dot.size = new Size(6, 6);
  dot.cornerRadius = 3;
  dot.backgroundColor = GREEN;

  const t = s.addText("IziMarket");
  t.font = Font.boldSystemFont(size);
  t.textColor = WHITE;
  t.lineLimit = 1;
  return s;
}

function segmented(parent, active) {
  const box = parent.addStack();
  box.centerAlignContent();
  box.cornerRadius = 9;
  box.backgroundColor = PANEL;
  box.borderWidth = 1;
  box.borderColor = LINE;
  box.setPadding(2, 2, 2, 2);
  box.spacing = 2;

  for (const [k, info] of Object.entries(PERIODS)) {
    const item = box.addStack();
    item.centerAlignContent();
    item.cornerRadius = 7;
    item.setPadding(0, 6, 0, 6);
    item.size = new Size(0, 20);
    if (k === active) item.backgroundColor = PANEL_3;

    const t = item.addText(info.label);
    t.font = k === active ? Font.semiboldSystemFont(9) : Font.mediumSystemFont(9);
    t.textColor = k === active ? WHITE : MUTED;
    t.lineLimit = 1;

    if (supportsActions()) item.setAction?.(`Период: ${info.label}`, { id: `p:${k}` });
    else item.url = scriptUrl();
  }
  return box;
}

function refreshBtn(parent) {
  const b = parent.addStack();
  b.centerAlignContent();
  b.cornerRadius = 8;
  b.backgroundColor = PANEL_3;
  b.borderWidth = 1;
  b.borderColor = LINE;
  b.size = new Size(24, 20);

  const sym = SFSymbol.named("arrow.clockwise");
  if (sym) {
    sym.applyFont(Font.semiboldSystemFont(9));
    const img = b.addImage(sym.image);
    img.tintColor = TEXT;
    img.imageSize = new Size(10, 10);
  }
  if (supportsActions()) b.setAction?.("Обновить", { id: "refresh" });
  else b.url = scriptUrl();
  return b;
}

function header(w, periodKey, isPinned, update) {
  const h = w.addStack();
  h.centerAlignContent();
  const brand = brandMark(h, 13);
  brand.url = scriptUrl();
  h.addSpacer();

  if (isPinned) {
    const t = h.addText(PERIODS[periodKey].label);
    t.font = Font.mediumSystemFont(10);
    t.textColor = MUTED;
    t.lineLimit = 1;
  } else {
    segmented(h, periodKey);
  }

  if (update) {
    h.addSpacer(6);
    const b = badge(h, `v${update.version}`, GREEN_HEX);
    b.url = scriptUrl();
  }

  h.addSpacer(6);
  refreshBtn(h);
  return h;
}

function badge(parent, text, tone) {
  const b = parent.addStack();
  b.centerAlignContent();
  b.cornerRadius = 9;
  b.size = new Size(0, 17);
  b.setPadding(0, 6, 0, 6);
  b.backgroundColor = new Color(tone, 0.14);

  const t = b.addText(text);
  t.font = Font.semiboldSystemFont(9);
  t.textColor = new Color(tone);
  t.lineLimit = 1;
  return b;
}

const trendInfo = d => {
  if (!d || !(d.prevEarned > 0)) return null;
  const pct = Math.round(((d.earned - d.prevEarned) / d.prevEarned) * 100);
  return { pct: Math.abs(pct), up: pct >= 0 };
};

function statColumn(parent, label, value, color, foot) {
  const c = parent.addStack();
  c.layoutVertically();

  const l = c.addText(label);
  l.font = Font.mediumSystemFont(9);
  l.textColor = MUTED;
  l.lineLimit = 1;
  l.minimumScaleFactor = 0.7;

  c.addSpacer(2);

  const v = c.addText(String(value));
  v.font = Font.boldSystemFont(15);
  v.textColor = color;
  v.lineLimit = 1;
  v.minimumScaleFactor = 0.55;

  c.addSpacer(1);

  const f = c.addText(foot);
  f.font = Font.systemFont(8);
  f.textColor = MUTED;
  f.lineLimit = 1;
  f.minimumScaleFactor = 0.6;
  return c;
}

function statsCard(parent, d, rub) {
  const box = card(parent, 10);
  const row = box.addStack();
  row.centerAlignContent();

  const cols = [
    ["Доступно", rub(d.available), d.available == null ? MUTED : WHITE, `всего ${rub(d.total)}`],
    [
      "В удержании",
      rub(d.held),
      d.held == null ? MUTED : d.held > 0 ? YELLOW : TEXT,
      d.held == null ? "нет данных" : d.held > 0 ? "забронировано" : "нет удержаний"
    ],
    ["Доход", rub(d.earned), GREEN, `оборот ${rub(d.turnover)}`],
    ["Продажи", fmtNum(d.sales), WHITE, `чек ${rub(d.avgCheck)}`]
  ];

  row.addSpacer();
  cols.forEach((c, i) => {
    if (i) row.addSpacer();
    statColumn(row, c[0], c[1], c[2], c[3]);
  });
  row.addSpacer();
  return box;
}

function chartCard(parent, d, rub, width, height) {
  const box = card(parent, 10);
  const head = box.addStack();
  head.centerAlignContent();

  const title = head.addText("Динамика дохода");
  title.font = Font.semiboldSystemFont(11);
  title.textColor = WHITE;
  title.lineLimit = 1;

  const tr = trendInfo(d);
  if (tr) {
    head.addSpacer(6);
    badge(head, `${tr.up ? "↑" : "↓"} ${tr.pct}%`, tr.up ? GREEN_HEX : RED_HEX);
  }

  head.addSpacer();

  const count = head.addText(`${d.days.length} дн.`);
  count.font = Font.systemFont(9);
  count.textColor = MUTED;
  count.lineLimit = 1;

  box.addSpacer(6);

  if (!d.days.length) {
    const empty = box.addStack();
    empty.centerAlignContent();
    empty.cornerRadius = 10;
    empty.borderWidth = 1;
    empty.borderColor = LINE;
    empty.size = new Size(0, height);
    empty.addSpacer();
    const e = empty.addText("Нет данных за период");
    e.font = Font.systemFont(10);
    e.textColor = MUTED;
    empty.addSpacer();
    return box;
  }

  const img = box.addImage(chartImage(d.days, width, height));
  img.imageSize = new Size(width, height);

  box.addSpacer(4);

  const axis = box.addStack();
  axis.centerAlignContent();

  if (d.days.length === 1) {
    axis.addSpacer();
    const only = axis.addText(shortDate(d.days[0].date));
    only.font = Font.systemFont(9);
    only.textColor = MUTED;
    axis.addSpacer();
  } else {
    const first = axis.addText(shortDate(d.days[0].date));
    first.font = Font.systemFont(9);
    first.textColor = MUTED;
    axis.addSpacer();
    const last = axis.addText(shortDate(d.days[d.days.length - 1].date));
    last.font = Font.systemFont(9);
    last.textColor = MUTED;
  }

  return box;
}

function topCard(parent, items, limit, rub) {
  const box = card(parent, 10);
  const head = box.addStack();
  head.centerAlignContent();

  const title = head.addText("Топ товары");
  title.font = Font.semiboldSystemFont(11);
  title.textColor = WHITE;
  title.lineLimit = 1;

  head.addSpacer();

  const right = head.addText("по доходу");
  right.font = Font.systemFont(9);
  right.textColor = MUTED;
  right.lineLimit = 1;

  box.addSpacer(6);

  const list = items.slice(0, limit);
  if (!list.length) {
    const empty = box.addText("Продаж за период нет");
    empty.font = Font.systemFont(10);
    empty.textColor = MUTED;
    box.addSpacer();
    return box;
  }

  list.forEach((p, i) => {
    if (i > 0) {
      box.addSpacer(4);
      const sep = box.addStack();
      sep.size = new Size(0, 1);
      sep.backgroundColor = LINE;
      box.addSpacer(4);
    }

    const row = box.addStack();
    row.centerAlignContent();
    row.spacing = 6;

    const idx = row.addStack();
    idx.size = new Size(10, 0);
    const n = idx.addText(String(i + 1));
    n.font = Font.mediumSystemFont(9);
    n.textColor = MUTED_STILL;
    n.lineLimit = 1;

    const name = row.addText(p.title || "Товар");
    name.font = Font.systemFont(10.5);
    name.textColor = TEXT;
    name.lineLimit = 1;
    name.minimumScaleFactor = 0.8;

    row.addSpacer();

    const sales = row.addText(`${fmtNum(p.sales ?? 0)} шт`);
    sales.font = Font.systemFont(9);
    sales.textColor = MUTED;
    sales.lineLimit = 1;

    const value = row.addText(rub((p.earned || p.turnover)?.amount_minor));
    value.font = Font.semiboldSystemFont(10);
    value.textColor = GREEN;
    value.lineLimit = 1;
    value.minimumScaleFactor = 0.7;
  });

  box.addSpacer();
  return box;
}

function footer(w, cache, options = {}) {
  const f = w.addStack();
  f.centerAlignContent();

  const label = f.addText(options.text || "");
  label.font = Font.systemFont(9);
  label.textColor = options.tone || MUTED;
  label.lineLimit = 1;
  label.minimumScaleFactor = 0.8;

  f.addSpacer();

  const upd = f.addDate(new Date(cache?.ts || Date.now()));
  upd.applyTimeStyle();
  upd.font = Font.systemFont(9);
  upd.textColor = MUTED;

  if (options.cycle) {
    if (supportsActions()) f.setAction?.("Сменить период", { id: "cycle" });
    else f.url = scriptUrl();
  }
  return f;
}

function errorPanel(w, message, family) {
  const small = family === "small";
  const box = card(w);
  box.url = scriptUrl();
  brandMark(box, 12);
  box.addSpacer(small ? 4 : 6);

  const t = box.addText(message);
  t.font = Font.mediumSystemFont(small ? 10.5 : 11);
  t.textColor = RED;
  t.lineLimit = small ? 3 : 5;
  t.minimumScaleFactor = 0.8;

  if (!small) {
    box.addSpacer(4);
    const hint = box.addText("Открой IziMarket в Scriptable и проверь API-ключ");
    hint.font = Font.systemFont(9.5);
    hint.textColor = MUTED;
    hint.lineLimit = 2;
  }

  box.addSpacer(small ? 4 : 6);

  const action = box.addStack();
  action.centerAlignContent();
  action.cornerRadius = 10;
  action.backgroundColor = new Color(GREEN_HEX, 0.16);
  action.setPadding(6, 10, 6, 10);
  const at = action.addText("Открыть настройки");
  at.font = Font.semiboldSystemFont(10);
  at.textColor = GREEN;
  at.lineLimit = 1;
  action.url = scriptUrl();
}

function screenTall() {
  try {
    const s = Device.screenSize();
    return Math.max(Number(s.width) || 0, Number(s.height) || 0);
  } catch { return 844; }
}

function isPad() {
  try { return Device.isPad(); } catch { return false; }
}

function largeChartHeight() {
  if (isPad()) return 54;
  const tall = screenTall();
  if (tall < 700) return 40;
  if (tall < 812) return 48;
  return 54;
}

function largeTopLimit() {
  if (isPad()) return 3;
  return screenTall() < 700 ? 2 : 3;
}

/* ---------- виджет: рендер ---------- */
function render(cache, err, family, periodKey, isPinned, settings, update) {
  const rub = m => formatRub(m, settings);
  const pk = hasPeriod(periodKey) ? periodKey : "7d";
  const per = PERIODS[pk];
  const entry = cache?.periods?.[pk] || null;
  const d = entry
    ? {
        available: cache.available ?? null,
        held: cache.held ?? null,
        total: cache.total ?? null,
        ...entry,
        days: entry.days || [],
        top: entry.top || []
      }
    : null;

  const w = new ListWidget();
  w.refreshAfterDate = new Date(Date.now() + (settings.refreshMin || 15) * 60000);

  /* --- аксессуары на циферблате --- */
  if (family === "accessoryInline") {
    w.url = scriptUrl();
    const t = w.addText(
      err || !d ? "IziMarket: ошибка" : `IziMarket · ${per.label}: ${compactRub(d.earned, settings)}`
    );
    t.font = Font.semiboldSystemFont(12);
    t.lineLimit = 1;
    return w;
  }

  if (family === "accessoryCircular") {
    w.url = scriptUrl();
    w.addAccessoryWidgetBackground = true;
    if (err || !d) {
      const e = w.addText("!");
      e.font = Font.boldSystemFont(16);
      return w;
    }
    w.addSpacer();
    const v = w.addText(compactRub(d.earned, settings));
    v.font = Font.boldSystemFont(11);
    v.textColor = Color.white();
    v.lineLimit = 1;
    v.minimumScaleFactor = 0.45;
    const s = w.addText(`${fmtNum(d.sales)} шт`);
    s.font = Font.systemFont(8);
    s.textColor = Color.white();
    s.lineLimit = 1;
    w.addSpacer();
    return w;
  }

  if (family === "accessoryRectangular") {
    w.url = scriptUrl();
    if (err) {
      const e = w.addText(err);
      e.font = Font.systemFont(10);
      e.lineLimit = 2;
      return w;
    }
    if (!d) {
      const e = w.addText("IziMarket: нет данных");
      e.font = Font.systemFont(10);
      return w;
    }
    const l1 = w.addText(`IziMarket · ${per.label}`);
    l1.font = Font.semiboldSystemFont(10);
    l1.lineLimit = 1;
    const l2 = w.addText(compactRub(d.earned, settings));
    l2.font = Font.boldSystemFont(14);
    l2.lineLimit = 1;
    const l3 = w.addText(`${fmtNum(d.sales)} продаж · чек ${compactRub(d.avgCheck, settings)}`);
    l3.font = Font.systemFont(9);
    l3.lineLimit = 1;
    l3.minimumScaleFactor = 0.7;
    return w;
  }

  /* --- домашний экран --- */
  w.backgroundColor = BG;
  w.setPadding(14, 14, 12, 14);
  if (!supportsActions()) w.url = scriptUrl();

  if (err) {
    errorPanel(w, err, family);
    return w;
  }
  if (!d) {
    errorPanel(w, "Нет данных для отображения", family);
    return w;
  }

  const rangeText = pk === "1d" ? "сегодня" : `за ${per.label.toLowerCase()}`;
  const updateNote = update ? `обновление v${update.version}` : null;
  const headerUpdate = update && family !== "medium" && (isPad() || screenTall() >= 700) ? update : null;

  if (family === "small") {
    const top = w.addStack();
    top.centerAlignContent();

    const label = top.addText(pk === "1d" ? "Доход сегодня" : `Доход · ${per.label}`);
    label.font = Font.mediumSystemFont(10);
    label.textColor = MUTED;
    label.lineLimit = 1;

    top.addSpacer();

    const tr = trendInfo(d);
    if (tr) badge(top, `${tr.up ? "↑" : "↓"} ${tr.pct}%`, tr.up ? GREEN_HEX : RED_HEX);

    w.addSpacer(5);

    const value = w.addText(rub(d.earned));
    value.font = Font.boldSystemFont(28);
    value.textColor = GREEN;
    value.lineLimit = 1;
    value.minimumScaleFactor = 0.5;

    w.addSpacer(7);

    const row = w.addStack();
    row.centerAlignContent();

    const sales = row.addText(
      `${fmtNum(d.sales)} ${plural(d.sales, "продажа", "продажи", "продаж")}`
    );
    sales.font = Font.systemFont(10);
    sales.textColor = TEXT;
    sales.lineLimit = 1;

    row.addSpacer();

    const avg = row.addText(`чек ${rub(d.avgCheck)}`);
    avg.font = Font.systemFont(10);
    avg.textColor = MUTED;
    avg.lineLimit = 1;
    avg.minimumScaleFactor = 0.7;

    w.addSpacer();
    footer(w, cache, {
      text: updateNote || rangeText,
      tone: updateNote ? GREEN : MUTED,
      cycle: !isPinned
    });
    return w;
  }

  if (family === "medium") {
    header(w, pk, isPinned, null);
    w.addSpacer(8);
    statsCard(w, d, rub);
    w.addSpacer();
    footer(w, cache, {
      text: updateNote || `статистика ${rangeText}`,
      tone: updateNote ? GREEN : MUTED
    });
    return w;
  }

  const huge = family === "extraLarge";
  header(w, pk, isPinned, headerUpdate);
  w.addSpacer(6);
  statsCard(w, d, rub);
  w.addSpacer(6);

  if (huge) {
    const mid = w.addStack();
    mid.spacing = 10;

    const left = chartCard(mid, d, rub, 398, 120);
    left.size = new Size(424, 190);

    const right = topCard(mid, d.top, 6, rub);
    right.size = new Size(245, 190);
  } else {
    chartCard(w, d, rub, 278, largeChartHeight());
    w.addSpacer(6);
    topCard(w, d.top, largeTopLimit(), rub);
  }

  w.addSpacer();
  footer(w, cache, {
    text: updateNote && !headerUpdate ? updateNote : `статистика ${rangeText}`,
    tone: updateNote && !headerUpdate ? GREEN : MUTED
  });
  return w;
}

/* ---------- служебные диалоги ---------- */
async function notify(title, message) {
  const a = new Alert();
  a.title = title;
  a.message = String(message ?? "");
  a.addAction("ОК");
  await a.presentAlert();
}

function githubRepoOf(source) {
  const s = String(source || "").trim().replace(/\.git$/, "").replace(/\/+$/, "");
  const m = s.match(/^(?:https?:\/\/github\.com\/)?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/);
  return m ? m[1] : null;
}

function rawFileUrl(repo, ref) {
  return `https://raw.githubusercontent.com/${repo}/${encodeURIComponent(ref)}/${GITHUB_FILE}`;
}

async function fetchReleaseInfo(source) {
  const src = String(source || "").trim();
  if (!src) throw new Error("Не задан GitHub-репозиторий");

  // Прямая ссылка на raw .js — сразу скачиваем и читаем версию.
  if (/^https?:\/\//i.test(src) && !/^https?:\/\/github\.com\//i.test(src)) {
    const req = new Request(src);
    req.timeoutInterval = 25;
    req.headers = { "User-Agent": "IziMarket-Scriptable" };
    let code;
    try { code = await req.loadString(); }
    catch { throw new Error("Не удалось скачать файл с GitHub"); }
    if (!code || !code.includes("api.izi.market")) {
      throw new Error("Файл на GitHub не похож на скрипт IziMarket");
    }
    const version = parseVersion(code);
    if (!version) throw new Error("В удалённом файле не найдена версия");
    return { version, notes: "", url: src, page: null, code };
  }

  const repo = githubRepoOf(src);
  if (!repo) throw new Error("Укажи owner/repo или прямую ссылку на .js");

  let tag = null;
  let notes = "";
  let page = null;
  let url = null;

  try {
    const req = new Request(`https://api.github.com/repos/${repo}/releases/latest`);
    req.timeoutInterval = 8;
    req.headers = { "User-Agent": "IziMarket-Scriptable", Accept: "application/vnd.github+json" };
    const rel = await req.loadJSON();
    if (rel?.tag_name) {
      tag = String(rel.tag_name);
      notes = rel.body ? String(rel.body).trim().slice(0, 400) : "";
      page = rel.html_url || `https://github.com/${repo}/releases`;
      const asset = (rel.assets || []).find(a => a.name === GITHUB_FILE || a.name?.endsWith(".js"));
      if (asset?.browser_download_url) url = asset.browser_download_url;
    }
  } catch {}

  if (!tag) {
    try {
      const req = new Request(`https://api.github.com/repos/${repo}/tags?per_page=50`);
      req.timeoutInterval = 8;
      req.headers = { "User-Agent": "IziMarket-Scriptable", Accept: "application/vnd.github+json" };
      const list = await req.loadJSON();
      const best = (Array.isArray(list) ? list : [])
        .filter(t => /^v?\d+(?:\.\d+)*$/.test(String(t?.name || "")))
        .reduce((b, t) => (!b || compareVersions(t.name, b.name) > 0 ? t : b), null);
      if (best?.name) {
        tag = String(best.name);
        page = `https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}`;
      }
    } catch {}
  }

  if (!tag) {
    // Ни релизов, ни тегов — проверяем файл в ветке по умолчанию.
    const branchUrl = rawFileUrl(repo, "HEAD");
    const req = new Request(branchUrl);
    req.timeoutInterval = 15;
    req.headers = { "User-Agent": "IziMarket-Scriptable" };
    let code = null;
    try { code = await req.loadString(); } catch {}
    if (!code || !code.includes("api.izi.market")) {
      throw new Error("Файл на GitHub не похож на скрипт IziMarket");
    }
    const version = parseVersion(code);
    if (!version) throw new Error("Не удалось определить версию на GitHub");
    return { version, notes: "", url: branchUrl, page: `https://github.com/${repo}`, code };
  }

  return {
    version: tag.replace(/^v/i, ""),
    notes,
    url: url || rawFileUrl(repo, tag),
    page
  };
}

function availableUpdate() {
  const latest = state.update?.latest;
  return latest && isNewer(latest.version, VERSION) ? latest : null;
}

async function checkForUpdate(force = false) {
  const meta = state.update || {};
  const fresh = meta.checkedAt && Date.now() - meta.checkedAt < UPDATE_CHECK_HOURS * 3600000;
  if (!force && fresh) return availableUpdate();

  const repo = String(state.settings.githubRepo || "").trim();
  if (!repo) return availableUpdate();

  try {
    const info = await fetchReleaseInfo(repo);
    const metaLatest = isNewer(info.version, VERSION)
      ? { version: info.version, notes: info.notes || "", url: info.url, page: info.page || null }
      : null;
    state.update = { checkedAt: Date.now(), latest: metaLatest };
    saveState();
    return metaLatest ? { ...metaLatest, code: info.code } : null;
  } catch (e) {
    // Не долбим GitHub на каждом обновлении виджета, если сеть/репозиторий недоступны.
    state.update = { checkedAt: Date.now(), latest: meta.latest || null };
    saveState();
    if (force) throw e;
    return availableUpdate();
  }
}

async function ensureGithubRepo() {
  if (state.settings.githubRepo) return true;
  const a = new Alert();
  a.title = "GitHub обновления";
  a.message = "Введи owner/repo (например user/izimarket) или прямую ссылку на raw .js";
  a.addTextField("owner/repo", GITHUB_REPO);
  a.addAction("Сохранить");
  a.addCancelAction("Отмена");
  if (await a.presentAlert() === -1) return false;
  const src = a.textFieldValue(0).trim();
  if (!src) return false;
  state.settings.githubRepo = src;
  saveState();
  return true;
}

async function downloadAndInstall(latest) {
  if (!latest) throw new Error(`Установлена актуальная версия v${VERSION}`);

  let code = latest.code;
  if (!code) {
    const req = new Request(latest.url);
    req.timeoutInterval = 60;
    req.headers = { "User-Agent": "IziMarket-Scriptable" };
    try { code = await req.loadString(); }
    catch { throw new Error("Не удалось скачать обновление"); }
  }

  const remote = parseVersion(code);
  if (!remote || !code.includes("api.izi.market")) {
    throw new Error("Файл обновления повреждён или не похож на IziMarket");
  }
  if (!isNewer(remote, VERSION)) throw new Error("В файле нет более новой версии");

  const files = module.filename.includes("/Mobile Documents/") ? FileManager.iCloud() : FileManager.local();
  try {
    if (files.fileExists(module.filename)) {
      fm.writeString(backupFile, files.readString(module.filename));
    }
  } catch {}
  files.writeString(module.filename, code);
  state.update = { checkedAt: Date.now(), latest: null };
  saveState();
  return remote;
}

async function installUpdate() {
  const latest = await checkForUpdate(true);
  return downloadAndInstall(latest);
}

/* ---------- превью и настройки ---------- */
async function presentPreview(fam, period, isPinned, settings) {
  let w;
  try {
    w = render(
      await load(await getToken(), period, !isPinned && (fam === "large" || fam === "extraLarge")),
      null, fam, period, isPinned, settings, availableUpdate()
    );
  } catch (e) {
    w = render(null, e.message, fam, period, isPinned, settings, availableUpdate());
  }
  if (fam === "small") await w.presentSmall();
  else if (fam === "medium") await w.presentMedium();
  else if (fam === "extraLarge" && w.presentExtraLarge) await w.presentExtraLarge();
  else await w.presentLarge();
}

async function openSettings(state, getPeriod, setPeriod) {
  const settings = state.settings;
  let nextPreview = null;

  const addHeader = (t, title) => {
    const r = new UITableRow();
    r.isHeader = true;
    r.backgroundColor = BG;
    r.height = 34;
    const c = r.addText(title);
    c.titleFont = Font.boldSystemFont(11);
    c.titleColor = MUTED;
    t.addRow(r);
  };

  const addItem = (t, title, subtitle, value, onSelect, opts = {}) => {
    const r = new UITableRow();
    r.backgroundColor = PANEL;
    r.height = subtitle ? 58 : 48;
    r.dismissOnSelect = Boolean(opts.dismiss);

    const left = r.addText(title, subtitle || "");
    left.widthWeight = 68;
    left.titleFont = Font.mediumSystemFont(15);
    left.titleColor = opts.destructive ? RED : WHITE;
    if (subtitle) {
      left.subtitleFont = Font.systemFont(12);
      left.subtitleColor = MUTED;
    }

    if (value != null) {
      const right = r.addText(String(value));
      right.widthWeight = 32;
      right.rightAligned();
      right.titleFont = Font.semiboldSystemFont(13);
      right.titleColor = opts.active ? GREEN : MUTED;
    }

    r.onSelect = onSelect;
    t.addRow(r);
  };

  while (true) {
    nextPreview = null;
    const table = new UITable();
    table.showSeparators = true;
    try { table.backgroundColor = BG; } catch {}
    try { table.separatorColor = LINE; } catch {}

    const rebuild = () => {
      table.removeAllRows();
      const curPeriod = getPeriod();

      addHeader(table, `IZIMARKET · v${VERSION}`);
      [
        ["Превью: Small", "small"],
        ["Превью: Medium", "medium"],
        ["Превью: Large", "large"],
        ["Превью: Extra Large", "extraLarge"]
      ].forEach(([lbl, fam]) => {
        addItem(table, lbl, null, "Открыть ›", () => { nextPreview = fam; }, { dismiss: true });
      });

      addHeader(table, "ПЕРИОД ПО УМОЛЧАНИЮ");
      Object.entries(PERIODS).forEach(([k, info]) => {
        addItem(table, info.label, null, curPeriod === k ? "✓" : "", () => {
          setPeriod(k);
          rebuild();
        }, { active: curPeriod === k });
      });

      addHeader(table, "ОТОБРАЖЕНИЕ И ОБНОВЛЕНИЕ");
      addItem(table, "Показывать копейки", "Копейки, если сумма не целая", settings.decimals ? "Вкл" : "Выкл", () => {
        settings.decimals = !settings.decimals;
        saveState();
        rebuild();
      }, { active: settings.decimals });

      addItem(table, "Режим приватности", "Скрывать суммы (••• ₽)", settings.privacy ? "Вкл" : "Выкл", () => {
        settings.privacy = !settings.privacy;
        saveState();
        rebuild();
      }, { active: settings.privacy });

      addItem(table, "Интервал обновления", "Частота запроса iOS для виджета", `${settings.refreshMin} мин`, () => {
        const idx = REFRESH_OPTIONS.indexOf(settings.refreshMin);
        settings.refreshMin = REFRESH_OPTIONS[(idx + 1) % REFRESH_OPTIONS.length];
        saveState();
        rebuild();
      });

      addHeader(table, "API И ДАННЫЕ");
      const tokenPreview = Keychain.contains(KEY_ID)
        ? `••••${Keychain.get(KEY_ID).slice(-4)}`
        : "Не задан";
      addItem(table, "Сменить API-ключ", `Текущий: ${tokenPreview}`, "Изменить", async () => {
        try {
          await askToken("Вставь новый ключ (izp_...)");
          rebuild();
        } catch (e) {
          if (!e.cancelled) await notify("Ошибка", e.message);
        }
      });

      const cached = read(cacheFile, null);
      const cacheSub = cached?.ts
        ? `Обновлено: ${new Date(cached.ts).toLocaleTimeString("ru-RU")}`
        : "Кэш пуст";
      addItem(table, "Обновить данные сейчас", cacheSub, "Сброс", async () => {
        removeCache();
        try {
          await load(await getToken(), getPeriod(), true, true);
          await notify("Готово", "Данные обновлены");
        } catch (e) {
          await notify("Ошибка", e.message);
        }
        rebuild();
      });

      addItem(table, "Открыть izi.market", "Кабинет продавца и выпуск API-ключа", "Перейти ›", () => {
        Safari.open("https://izi.market");
      });

      addHeader(table, "GITHUB ОБНОВЛЕНИЯ");
      const latest = availableUpdate();
      const checked = state.update?.checkedAt
        ? new Date(state.update.checkedAt).toLocaleTimeString("ru-RU")
        : null;
      addItem(
        table,
        "Проверить обновления",
        checked
          ? `${settings.githubRepo || "репозиторий не задан"} · проверено ${checked}`
          : (settings.githubRepo || "Репозиторий не задан"),
        latest ? `v${latest.version}` : `v${VERSION}`,
        async () => {
          try {
            if (!(await ensureGithubRepo())) return;
            const found = await checkForUpdate(true);
            if (found) {
              const notes = found.notes ? `\n\n${found.notes}` : "";
              const ask = new Alert();
              ask.title = `Доступна v${found.version}`;
              ask.message = `Текущая версия: v${VERSION}${notes}`;
              ask.addAction("Установить");
              ask.addCancelAction("Позже");
              if (await ask.presentAlert() === 0) {
                const version = await downloadAndInstall(found);
                await notify("Готово", `Скрипт обновлён до v${version}. Перезапусти его в Scriptable.`);
              }
            } else {
              await notify("Обновлений нет", `Установлена актуальная версия v${VERSION}`);
            }
          } catch (e) {
            await notify("Ошибка обновления", e.message);
          }
          rebuild();
        },
        { active: Boolean(latest) }
      );

      if (latest) {
        addItem(
          table,
          `Установить v${latest.version}`,
          "Скачать и заменить скрипт (с резервной копией)",
          "Обновить",
          async () => {
            try {
              const version = await installUpdate();
              await notify("Готово", `Скрипт обновлён до v${version}. Перезапусти его в Scriptable.`);
            } catch (e) {
              await notify("Ошибка обновления", e.message);
            }
            rebuild();
          },
          { active: true }
        );
      }

      if (settings.githubRepo) {
        addItem(table, "Сменить GitHub источник", settings.githubRepo, "Изменить", async () => {
          const a = new Alert();
          a.title = "GitHub репозиторий";
          a.addTextField("owner/repo", settings.githubRepo);
          a.addAction("Сохранить");
          a.addDestructiveAction("Очистить");
          a.addCancelAction("Отмена");
          const res = await a.presentAlert();
          if (res === 0) {
            settings.githubRepo = a.textFieldValue(0).trim();
            state.update = {};
            saveState();
          } else if (res === 1) {
            settings.githubRepo = "";
            state.update = {};
            saveState();
          }
          rebuild();
        });
      }

      table.reload();
    };

    rebuild();
    await table.present(false);
    if (!nextPreview) break;
    await presentPreview(nextPreview, getPeriod(), false, settings);
  }
}

/* ---------- точка входа ---------- */
const state = read(stateFile, { periods: {}, settings: {} });
state.periods ||= {};
state.update ||= {};
state.settings = { ...DEFAULT_SETTINGS, ...(state.settings || {}) };
if (!REFRESH_OPTIONS.includes(state.settings.refreshMin)) state.settings.refreshMin = 15;

const saveState = () => write(stateFile, state);

const param = (args.widgetParameter || "").trim();
const isPinned = hasPeriod(param);
const slot = param || "default";
let period = isPinned ? param : (hasPeriod(state.periods[slot]) ? state.periods[slot] : "7d");

const savePeriod = p => {
  period = p;
  state.periods[slot] = p;
  saveState();
};

const family = config.runsInWidget ? config.widgetFamily : null;
const needAllFor = fam => !isPinned && (fam === "large" || fam === "extraLarge" || fam === "extraLargePortrait");

if (args.widgetAction?.id) {
  const id = String(args.widgetAction.id);
  if (id.startsWith("p:") && hasPeriod(id.slice(2))) savePeriod(id.slice(2));
  else if (id === "cycle" && !isPinned) {
    const keys = Object.keys(PERIODS);
    savePeriod(keys[(keys.indexOf(period) + 1) % keys.length]);
  } else if (id === "refresh") {
    try { await load(await getToken(), period, needAllFor(family), true); } catch {}
  } else if (id === "settings") {
    Safari.open(scriptUrl());
  }
  Script.complete();
  return;
}

if (config.runsInApp) {
  try {
    await getToken();
    await checkForUpdate(false).catch(() => null);
    await openSettings(state, () => period, savePeriod);
  } catch (e) {
    if (!e.cancelled) await notify("IziMarket", e.message);
  }
  Script.complete();
  return;
}

let update = availableUpdate();
if (!String(family || "").startsWith("accessory")) {
  try { update = await checkForUpdate(false) || availableUpdate(); } catch {}
}

let w;
try {
  w = render(await load(await getToken(), period, needAllFor(family)), null, family, period, isPinned, state.settings, update);
} catch (e) {
  w = render(null, e.message, family, period, isPinned, state.settings, update);
}

Script.setWidget(w);
Script.complete();
