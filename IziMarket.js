// @version 1.2.0
const VERSION = "1.2.0";
const GITHUB_REPO = "lonestill/izimarket-widget";
const API = "https://api.izi.market/api/public/v1";
const KEY_ID = "izimarket_api_key";

const fm = FileManager.local();
const stateFile = fm.joinPath(fm.documentsDirectory(), "izimarket_state.json");
const cacheFile = fm.joinPath(fm.documentsDirectory(), "izimarket_cache.json");
const backupFile = fm.joinPath(fm.documentsDirectory(), "izimarket_backup.js");

// Палитра izi.market
const BG = new Color("#1e1e20");          // --primaryDarker
const CARD = new Color("#242427");        // --primaryDark
const BTN = new Color("#2c2c2e");         // --primary
const HAIRLINE = new Color("#f5f5f5", 0.08); // --hairline
const BAR_EMPTY = new Color("#515153", 0.45); // --textMutedStill
const WHITE = new Color("#f5f5f5");       // --textStrong
const TEXT = new Color("#d6d6d6");        // --textContent
const MUTED = new Color("#9c9c9f");       // --textMuted
const GREEN = new Color("#00ba78");       // --accent
const GREEN_DARK = new Color("#228e5d");  // --accentDark
const PILL_GRAD = [new Color("#49a87c"), new Color("#1d744c")]; // --accentGradient
const YELLOW = new Color("#ffc628");      // --warning
const RED = new Color("#ea4c4c");         // --danger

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

const read = (p, def) => {
  if (!fm.fileExists(p)) return def;
  try { return JSON.parse(fm.readString(p)); } catch { return def; }
};
const write = (p, v) => fm.writeString(p, JSON.stringify(v));
const removeCache = () => { if (fm.fileExists(cacheFile)) fm.remove(cacheFile); };
const hasPeriod = k => Object.hasOwn(PERIODS, k);

const daysAgoYmd = days => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const z = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
};

const isNewer = (remote, local) => {
  const a = String(remote).split(".").map(Number);
  const b = String(local).split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x !== y) return x > y;
  }
  return false;
};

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
  req.timeoutInterval = 10;
  req.headers = { Authorization: `Bearer ${token}`, Accept: "application/json", "Accept-Language": "ru" };
  const res = await req.loadJSON();
  if (res?.status) return res.data;

  const code = res?.data?.code;
  if (code === "public_api_key_invalid") {
    Keychain.remove(KEY_ID);
    removeCache();
    throw new AuthError("Ключ недействителен — введи новый в приложении");
  }
  throw new Error(res?.data?.message || code || "Ошибка API");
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
    top: ana.top_products || [],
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
    const [bal, ...anaList] = await Promise.all([
      apiGet("/balance", token),
      ...fetchKeys.map(k => apiGet(q(PERIODS[k].days), token))
    ]);
    const periods = { ...(cached?.periods || {}) };
    fetchKeys.forEach((k, idx) => { periods[k] = pack(anaList[idx], now); });

    const next = {
      ts: now,
      available: bal.available?.amount_minor ?? 0,
      held: bal.held?.amount_minor ?? 0,
      periods
    };
    write(cacheFile, next);
    return next;
  } catch (e) {
    if (e instanceof AuthError) throw e;
    if (cached?.periods?.[periodKey]) return cached;
    throw e;
  }
}

function formatRub(m, settings) {
  if (m == null) return "—";
  if (settings.privacy) return "••• ₽";
  const digits = settings.decimals ? 2 : 0;
  return (m / 100).toLocaleString("ru-RU", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  }) + " ₽";
}

function card(parent, horiz = false) {
  const s = parent.addStack();
  if (!horiz) s.layoutVertically();
  s.backgroundColor = CARD;
  s.borderWidth = 1;
  s.borderColor = HAIRLINE;
  s.cornerRadius = 12;
  s.setPadding(10, 12, 10, 12);
  return s;
}

function col(parent, title, val, color, size = 13) {
  const s = parent.addStack();
  s.layoutVertically();
  const t = s.addText(title);
  t.font = Font.mediumSystemFont(10);
  t.textColor = MUTED;
  t.lineLimit = 1;

  s.addSpacer(2);
  const v = s.addText(String(val));
  v.font = Font.boldSystemFont(size);
  v.textColor = color;
  v.lineLimit = 1;
  v.minimumScaleFactor = 0.7;
}

function pill(parent, title, actionId, active) {
  const p = parent.addStack();
  p.centerAlignContent();
  p.cornerRadius = 8;
  p.size = new Size(0, 24);
  p.setPadding(0, 8, 0, 8);

  if (active) {
    const g = new LinearGradient();
    g.colors = PILL_GRAD;
    g.locations = [0, 1];
    p.backgroundGradient = g;
  } else {
    p.backgroundColor = BTN;
    p.borderWidth = 1;
    p.borderColor = HAIRLINE;
  }

  p.addSpacer();
  const t = p.addText(title);
  t.font = Font.semiboldSystemFont(10);
  t.textColor = active ? WHITE : TEXT;
  t.lineLimit = 1;
  p.addSpacer();
  p.setAction?.(title, { id: actionId });
}

function refreshBtn(parent) {
  const p = parent.addStack();
  p.centerAlignContent();
  p.cornerRadius = 8;
  p.backgroundColor = BTN;
  p.borderWidth = 1;
  p.borderColor = HAIRLINE;
  p.size = new Size(32, 24);

  const sym = SFSymbol.named("arrow.clockwise");
  sym.applyFont(Font.semiboldSystemFont(11));
  const img = p.addImage(sym.image);
  img.tintColor = TEXT;
  img.imageSize = new Size(12, 12);
  p.setAction?.("Обновить", { id: "refresh" });
}

function chart(days, h) {
  const w = 300;
  const ctx = new DrawContext();
  ctx.size = new Size(w, h);
  ctx.opaque = false;
  ctx.respectScreenScale = true;

  if (!days.length) return { img: ctx.getImage(), max: 0 };

  const vals = days.map(d => Math.max(0, d.earned?.amount_minor ?? 0));
  const max = Math.max(...vals, 1);
  const gap = days.length > 15 ? 3 : 5;
  const bw = Math.max(3, (w - gap * (days.length - 1)) / days.length);

  vals.forEach((v, i) => {
    const bh = v > 0 ? Math.max(5, Math.round((v / max) * (h - 4))) : 3;
    const path = new Path();
    path.addRoundedRect(new Rect(i * (bw + gap), h - bh, bw, bh), 2, 2);
    ctx.setFillColor(v === max && v > 0 ? GREEN : (v > 0 ? GREEN_DARK : BAR_EMPTY));
    ctx.addPath(path);
    ctx.fillPath();
  });

  return { img: ctx.getImage(), max };
}

function render(cache, err, family, periodKey, isPinned, settings) {
  const rub = m => formatRub(m, settings);
  const w = new ListWidget();
  w.refreshAfterDate = new Date(Date.now() + (settings.refreshMin || 15) * 60000);
  const pLabel = PERIODS[periodKey].label;
  const d = cache ? { available: cache.available, held: cache.held, ...cache.periods[periodKey] } : null;

  if (family === "accessoryCircular") {
    if (err) { w.addText("!").font = Font.boldSystemFont(16); return w; }
    const val = settings.privacy ? "•••₽" : `${Math.floor(d.earned / 100)}₽`;
    const t = w.addText(val);
    t.font = Font.boldSystemFont(12);
    t.minimumScaleFactor = 0.5;
    w.addText(`${d.sales} шт`).font = Font.systemFont(9);
    return w;
  }

  if (family === "accessoryInline") {
    w.addText(err ? "Izi: ошибка" : `Izi (${pLabel}): ${rub(d.earned)} • ${d.sales} шт.`);
    return w;
  }

  if (family === "accessoryRectangular") {
    if (err) { w.addText(err).font = Font.systemFont(11); return w; }
    w.addText(`Izi • ${pLabel}`).font = Font.boldSystemFont(11);
    w.addText(`Доход: ${rub(d.earned)}`).font = Font.boldSystemFont(12);
    w.addText(`Продаж: ${d.sales} | Чек: ${rub(d.avgCheck)}`).font = Font.systemFont(10);
    return w;
  }

  w.backgroundColor = BG;
  w.setPadding(12, 16, 10, 16);

  if (err) {
    const t = w.addText(err);
    t.font = Font.mediumSystemFont(12);
    t.textColor = RED;
    return w;
  }

  if (family === "small") {
    col(w, `Доход (${pLabel.toLowerCase()})`, rub(d.earned), GREEN, 20);
    w.addSpacer(8);
    const row = w.addStack();
    col(row, "Продажи", d.sales, WHITE, 14);
    row.addSpacer();
    col(row, "Ср. чек", rub(d.avgCheck), TEXT, 14);
  } else {
    const top = w.addStack();
    col(top, "Доступно", rub(d.available), WHITE, 19);
    top.addSpacer();
    col(top, "В удержании", rub(d.held), d.held > 0 ? YELLOW : MUTED, 19);

    w.addSpacer(8);
    const box = card(w, true);
    col(box, "Доход", rub(d.earned), GREEN);
    box.addSpacer();
    col(box, "Оборот", rub(d.turnover), WHITE);
    box.addSpacer();
    col(box, "Продажи", d.sales, WHITE);
    box.addSpacer();
    col(box, "Ср. чек", rub(d.avgCheck), TEXT);

    if (family !== "medium") {
      const huge = family === "extraLargePortrait" || family === "extraLarge";

      if (!isPinned) {
        w.addSpacer(8);
        const bar = w.addStack();
        bar.spacing = 6;
        for (const [k, info] of Object.entries(PERIODS)) {
          pill(bar, info.label, `p:${k}`, k === periodKey);
        }
        refreshBtn(bar);
      }

      w.addSpacer(8);
      if (d.days.length > 1) {
        const chBox = card(w);
        const ch = huge ? 64 : 44;
        const { img, max } = chart(d.days, ch);

        const hd = chBox.addStack();
        const ct = hd.addText("Динамика дохода");
        ct.font = Font.semiboldSystemFont(10);
        ct.textColor = MUTED;
        hd.addSpacer();
        const pk = hd.addText(`пик ${rub(max)}`);
        pk.font = Font.systemFont(10);
        pk.textColor = MUTED;

        chBox.addSpacer(6);
        chBox.addImage(img).imageSize = new Size(300, ch);
      } else {
        const cmp = card(w, true);
        col(cmp, "Вчера доход", rub(d.prevEarned), TEXT);
        cmp.addSpacer();
        col(cmp, "Вчера продаж", d.prevSales, TEXT);
        cmp.addSpacer();
        const diff = d.prevEarned > 0
          ? `${d.earned >= d.prevEarned ? "+" : ""}${Math.round(((d.earned - d.prevEarned) / d.prevEarned) * 100)}%`
          : "—";
        col(cmp, "К вчера", diff, d.earned >= d.prevEarned ? GREEN : RED);
      }

      w.addSpacer(8);
      const list = card(w);
      const hdr = list.addText(`Топ товары (${pLabel.toLowerCase()})`);
      hdr.font = Font.semiboldSystemFont(10);
      hdr.textColor = MUTED;
      list.addSpacer(5);

      const items = d.top.slice(0, huge ? 6 : 3);
      if (!items.length) {
        const empty = list.addText("Продаж за период нет");
        empty.font = Font.systemFont(11);
        empty.textColor = MUTED;
      } else {
        for (const p of items) {
          const r = list.addStack();
          const n = r.addText(p.title || "Товар");
          n.font = Font.systemFont(11);
          n.textColor = TEXT;
          n.lineLimit = 1;
          r.addSpacer(8);
          const v = r.addText(`${p.sales} шт · ${rub(p.earned?.amount_minor)}`);
          v.font = Font.semiboldSystemFont(11);
          v.textColor = GREEN;
          v.lineLimit = 1;
          list.addSpacer(3);
        }
      }

      if (huge && d.days.length > 1) {
        w.addSpacer(8);
        const dBox = card(w);
        const dh = dBox.addText("Последние дни");
        dh.font = Font.semiboldSystemFont(10);
        dh.textColor = MUTED;
        dBox.addSpacer(5);

        for (const day of d.days.slice(-10).reverse()) {
          const r = dBox.addStack();
          const dt = r.addText(day.date.slice(5).split("-").reverse().join("."));
          dt.font = Font.systemFont(11);
          dt.textColor = MUTED;
          r.addSpacer();
          const val = r.addText(`${day.sales} шт · ${rub(day.earned?.amount_minor)}`);
          val.font = Font.semiboldSystemFont(11);
          val.textColor = day.sales > 0 ? WHITE : MUTED;
          dBox.addSpacer(3);
        }
      }
    }
  }

  w.addSpacer();
  const foot = w.addStack();
  foot.centerAlignContent();
  const label = family === "small"
    ? (periodKey === "1d" ? "сегодня" : `за ${pLabel}`)
    : (periodKey === "1d" ? "статистика за сегодня" : `статистика за последние ${pLabel}`);
  const lbl = foot.addText(label);
  lbl.font = Font.systemFont(10);
  lbl.textColor = MUTED;
  lbl.lineLimit = 1;

  if ((family === "small" || family === "medium") && !isPinned) {
    foot.setAction?.("Сменить период", { id: "cycle" });
  }

  foot.addSpacer();
  const upd = foot.addDate(new Date(cache?.ts || Date.now()));
  upd.applyTimeStyle();
  upd.font = Font.systemFont(10);
  upd.textColor = MUTED;

  return w;
}

async function notify(title, message) {
  const a = new Alert();
  a.title = title;
  a.message = message;
  a.addAction("ОК");
  await a.presentAlert();
}

async function fetchGithubCode(source) {
  const s = source.trim().replace(/\.git$/, "").replace(/\/+$/, "");
  let rawUrl = null;
  let releaseNotes = "";

  if (/^https?:\/\/raw\.githubusercontent\.com\//i.test(s) || /^https?:\/\/.*\.js(\?.*)?$/i.test(s)) {
    rawUrl = s;
  } else {
    const m = s.match(/^(?:https?:\/\/github\.com\/)?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/);
    if (!m) throw new Error("Укажи owner/repo или прямую ссылку на .js");
    const repo = m[1];
    let ref = "HEAD";

    try {
      const apiReq = new Request(`https://api.github.com/repos/${repo}/releases/latest`);
      apiReq.timeoutInterval = 8;
      apiReq.headers = { "User-Agent": "IziMarket-Scriptable", Accept: "application/vnd.github+json" };
      const rel = await apiReq.loadJSON();
      if (rel?.tag_name) {
        ref = rel.tag_name;
        releaseNotes = rel.body ? `\n\n${rel.body.slice(0, 300)}` : "";
        const asset = rel.assets?.find(a => a.name?.endsWith(".js"));
        if (asset?.browser_download_url) rawUrl = asset.browser_download_url;
      }
    } catch {}

    rawUrl ||= `https://raw.githubusercontent.com/${repo}/${ref}/IziMarket.js`;
  }

  const req = new Request(rawUrl);
  req.timeoutInterval = 10;
  req.headers = { "User-Agent": "IziMarket-Scriptable" };
  const code = await req.loadString();
  return { code, releaseNotes };
}

async function checkUpdate(settings, saveState) {
  let src = (settings.githubRepo || "").trim();
  if (!src) {
    const a = new Alert();
    a.title = "GitHub обновления";
    a.message = "Введи owner/repo (например user/izimarket) или прямую ссылку на raw .js";
    a.addTextField("owner/repo", src);
    a.addAction("Сохранить и проверить");
    a.addCancelAction("Отмена");
    if (await a.presentAlert() === -1) return;
    src = a.textFieldValue(0).trim();
    if (!src) return;
    settings.githubRepo = src;
    saveState();
  }

  try {
    const { code, releaseNotes } = await fetchGithubCode(src);
    if (!code || !code.includes("api.izi.market")) {
      await notify("Обновление", "Файл на GitHub не похож на скрипт IziMarket");
      return;
    }
    const m = code.match(/@version\s+([0-9]+\.[0-9]+\.[0-9]+)/) || code.match(/VERSION\s*=\s*"([0-9]+\.[0-9]+\.[0-9]+)"/);
    const remote = m?.[1];
    if (!remote) {
      await notify("Обновление", "Не удалось определить версию удалённого файла");
      return;
    }
    if (!isNewer(remote, VERSION)) {
      await notify("Обновлений нет", `Установлена актуальная версия v${VERSION}`);
      return;
    }

    const ask = new Alert();
    ask.title = `Доступна v${remote}`;
    ask.message = `Текущая версия: v${VERSION}${releaseNotes}`;
    ask.addAction("Обновить");
    ask.addCancelAction("Позже");
    if (await ask.presentAlert() === -1) return;

    if (fm.fileExists(module.filename)) {
      fm.writeString(backupFile, fm.readString(module.filename));
    }
    fm.writeString(module.filename, code);
    await notify("Готово", `Скрипт обновлён до v${remote}. Перезапусти его в Scriptable.`);
  } catch (e) {
    await notify("Ошибка обновления", e.message);
  }
}

async function presentPreview(fam, period, isPinned, settings) {
  let w;
  try {
    w = render(await load(await getToken(), period, !isPinned && (fam === "large" || fam === "extraLarge")), null, fam, period, isPinned, settings);
  } catch (e) {
    w = render(null, e.message, fam, period, isPinned, settings);
  }
  if (fam === "small") await w.presentSmall();
  else if (fam === "medium") await w.presentMedium();
  else if (fam === "extraLarge" && w.presentExtraLarge) await w.presentExtraLarge();
  else await w.presentLarge();
}

async function openSettings(state, getPeriod, setPeriod) {
  const settings = state.settings;
  const saveState = () => write(stateFile, state);
  let nextPreview = null;

  const addHeader = (t, title) => {
    const r = new UITableRow();
    r.isHeader = true;
    r.backgroundColor = BG;
    r.height = 36;
    const c = r.addText(title);
    c.titleFont = Font.boldSystemFont(12);
    c.titleColor = MUTED;
    t.addRow(r);
  };

  const addItem = (t, title, subtitle, value, onSelect, opts = {}) => {
    const r = new UITableRow();
    r.backgroundColor = CARD;
    r.height = subtitle ? 54 : 46;
    r.dismissOnSelect = Boolean(opts.dismiss);
    const left = r.addText(title, subtitle || "");
    left.widthWeight = 70;
    left.titleFont = Font.mediumSystemFont(15);
    left.titleColor = opts.destructive ? RED : WHITE;
    if (subtitle) {
      left.subtitleFont = Font.systemFont(12);
      left.subtitleColor = MUTED;
    }
    if (value != null) {
      const right = r.addText(String(value));
      right.widthWeight = 30;
      right.rightAligned();
      right.titleFont = Font.semiboldSystemFont(14);
      right.titleColor = opts.active ? GREEN : MUTED;
    }
    r.onSelect = onSelect;
    t.addRow(r);
  };

  while (true) {
    nextPreview = null;
    const table = new UITable();
    table.showSeparators = true;

    const rebuild = () => {
      table.removeAllRows();
      const curPeriod = getPeriod();

      addHeader(table, `IZIMARKET • v${VERSION}`);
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
      addItem(table, "Показывать копейки", "Формат 1 234,56 ₽ или 1 235 ₽", settings.decimals ? "Вкл" : "Выкл", () => {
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
      const cacheSub = cached?.ts ? `Обновлено: ${new Date(cached.ts).toLocaleTimeString("ru-RU")}` : "Кэш пуст";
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

      addHeader(table, "GITHUB ОБНОВЛЕНИЯ");
      addItem(
        table,
        "Проверить обновления",
        settings.githubRepo ? settings.githubRepo : "Репозиторий не задан",
        `v${VERSION}`,
        async () => {
          await checkUpdate(settings, saveState);
          rebuild();
        }
      );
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
            saveState();
          } else if (res === 1) {
            settings.githubRepo = "";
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

const state = read(stateFile, { periods: {}, settings: {} });
state.periods ||= {};
state.settings = { ...DEFAULT_SETTINGS, ...(state.settings || {}) };
if (!REFRESH_OPTIONS.includes(state.settings.refreshMin)) state.settings.refreshMin = 15;

const param = (args.widgetParameter || "").trim();
const isPinned = hasPeriod(param);
const slot = param || "default";
let period = isPinned ? param : (hasPeriod(state.periods[slot]) ? state.periods[slot] : "7d");

const savePeriod = p => {
  period = p;
  state.periods[slot] = p;
  write(stateFile, state);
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
  }
  Script.complete();
  return;
}

if (config.runsInApp) {
  try {
    await getToken();
    await openSettings(state, () => period, savePeriod);
  } catch (e) {
    if (!e.cancelled) await notify("IziMarket", e.message);
  }
  Script.complete();
  return;
}

let w;
try {
  w = render(await load(await getToken(), period, needAllFor(family)), null, family, period, isPinned, state.settings);
} catch (e) {
  w = render(null, e.message, family, period, isPinned, state.settings);
}

Script.setWidget(w);
Script.complete();
