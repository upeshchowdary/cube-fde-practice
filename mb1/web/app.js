// The page: loads the report and shows it. All stock rules are in stock_alert.py.
// charts.js draws the charts, and forecast.js looks ahead in time.

import { createOrders, createRace, createRing, createRiskMap, createWeeks } from "./charts.js";
import { lookAhead } from "./forecast.js";

const $ = (id) => document.getElementById(id);
const DEFAULTS = { safety: 7, cover: 30 };
const LEAST = { safety: 0, cover: 1 };
const TEN_YEARS = 3650; // days; a date further away than this says nothing useful
const MAX_UPLOAD = 2_000_000; // same limit as dashboard.py
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const small = matchMedia("(max-width: 1023px)"); // the product opens as a sheet

// Every product is in one group, and the group says what to do
const GROUPS = {
  late: ["Already late", "Sells out before a delivery can arrive, so order now"],
  soon: ["Order today", "A delivery can still arrive in time"],
  fine: ["Order later", "Enough stock until the date shown"],
  idle: ["Not selling", "No sales, so nothing to order"],
};

const state = {
  upload: null,    // { name, bytes } of an opened file, or null for mb1/products.csv
  wanted: null,    // the file being loaded: the same as upload once it has arrived
  wish: { ...DEFAULTS }, // the settings the user chose, before one pushes the other
  report: null,    // the last good answer from Python
  days: 63,        // how many days the calendar shows
  sort: null,      // { key, down }, or null for most urgent first
  selected: null,  // sku of the product in the side panel
  filter: "all",   // or the name of one group
};
const rows = new Map(); // sku -> the parts of its table row, kept so that they can move

// ---------- Small helpers ----------

/** Make an element. Text is set as text, never as HTML, so a file cannot inject code. */
function make(tag, className = "", ...children) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...children);
  return element;
}
const count = (number, word) => `${number.toLocaleString("en")} ${word}${number === 1 ? "" : "s"}`;
const exact = (number, digits = 6) => number.toLocaleString("en", { maximumFractionDigits: digits });

/** Days of cover, with enough decimals to show which side of the limit it is on. */
function exactDays(cover, limit) {
  let digits = 3;
  while (digits < 10 && cover !== limit && Number(cover.toFixed(digits)) === limit) digits += 1;
  return exact(cover, digits);
}

/** The date a number of days from today, such as "4 Jan". Far dates also name the year. */
function dateIn(days, parts = { day: "numeric", month: "short", year: days > 300 ? "numeric" : undefined }) {
  const date = new Date();
  date.setDate(date.getDate() + Math.floor(days));
  return date.toLocaleDateString("en-GB", parts);
}
const isFar = (days) => days > TEN_YEARS;
const when = (days) => (days < 1 ? "today" : isFar(days) ? "in 10+ years" : dateIn(days));

function showProblem(text) {
  $("problem").textContent = text;
  $("problem").hidden = !text;
}

/** Change a number, and let the new one rise into place. */
function setNumber(element, text) {
  if (element.textContent === text) return;
  const isFirst = element.textContent === "";
  element.textContent = text;
  if (isFirst || calm.matches) return;
  element.animate([{ transform: "translateY(35%)", opacity: 0 }, { transform: "none", opacity: 1 }],
    { duration: 180, easing: "cubic-bezier(.23, 1, .32, 1)" });
}

/** A small note beside the pointer, or nothing. */
function showTip(sku, event) {
  const product = sku && findProduct(sku);
  $("tip").hidden = !product;
  if (!product) return;
  $("tip").replaceChildren(make("strong", "", product.name),
    `${product.cover_text} days left, delivery takes ${count(product.lead_time_days, "day")}`);
  $("tip").style.left = `${Math.min(event.clientX + 16, innerWidth - $("tip").offsetWidth - 12)}px`;
  $("tip").style.top = `${Math.max(12, event.clientY - $("tip").offsetHeight - 14)}px`;
}

// ---------- Talking to Python ----------

let lastRequest = 0;

/** Ask Python for a report. The page changes only if the answer is good. */
async function load(upload) {
  const request = ++lastRequest;
  state.wanted = upload; // so that moving a slider now does not lose this file
  const settings = new URLSearchParams({ safety_days: $("safety").value, cover_days: $("cover").value });
  const options = upload ? { method: "POST", body: upload.bytes } : {};
  let response, answer;
  try {
    response = await fetch(`/api/report?${settings}`, options);
    answer = await response.json();
  } catch {
    if (request === lastRequest) fail("Cannot reach the program. Start it again with: python -m mb1.dashboard");
    return;
  }
  if (request !== lastRequest) return; // a newer request has replaced this one
  if (!response.ok) {
    fail(`${upload ? upload.name : "products.csv"}: ${answer.error}.`);
    return;
  }

  const isNewFile = !state.report || upload !== state.upload;
  state.upload = upload;
  state.report = answer;
  showProblem("");
  if (isNewFile) startFile();
  render(isNewFile);
}

function fail(text) {
  const showing = state.report ? ` Still showing ${state.upload ? state.upload.name : "products.csv"}.` : "";
  showProblem(text + showing);
  state.wanted = state.upload;
  if (state.report) { // go back to the settings that match what is on the page
    state.wish = { safety: state.report.safety_days, cover: state.report.cover_days };
    showSettings(state.wish.safety, state.wish.cover);
  } else {
    $("headline").textContent = "No stock to show yet";
  }
}

/** Forget everything about the previous file. */
function startFile() {
  rows.clear();
  state.sort = null;
  state.filter = "all";
  state.selected = null;
  $("search").value = "";
  if ($("detail").open) $("detail").close();
}

/** Room for the longest delivery and the order after it, or at least a month, in whole weeks. */
function calendarDays() {
  const longest = Math.max(...state.report.products.map((product) => product.lead_time_days));
  return Math.ceil((longest + Math.max(30, state.report.cover_days)) / 7) * 7;
}

async function openFile(file) {
  if (!file) return;
  if (file.size > MAX_UPLOAD) {
    fail(`${file.name}: The file is larger than 2 MB.`);
    return;
  }
  try {
    load({ name: file.name, bytes: await file.arrayBuffer() });
  } catch {
    fail(`${file.name}: The file could not be opened.`);
  }
}

// ---------- Choosing what to show ----------

const findProduct = (sku) => state.report.products.find((product) => product.sku === sku);

function groupOf(product) {
  if (product.status === "NO SALES") return "idle";
  if (product.status === "OK") return "fine";
  return product.missed_units > 0 ? "late" : "soon";
}

const SORTS = {
  name: (a, b) => a.name.localeCompare(b.name),
  cover: (a, b) => (a.days_of_cover ?? Number.MAX_VALUE) - (b.days_of_cover ?? Number.MAX_VALUE),
  order: (a, b) => a.order_quantity - b.order_quantity,
  // The usual order: what runs out first, and for "Order later" what must be ordered first
  urgent: (a, b) => (a.order_in_days ?? 0) - (b.order_in_days ?? 0) || SORTS.cover(a, b),
};

/** The products that match the search, sorted inside each group. */
function visibleGroups() {
  const words = $("search").value.trim().toLowerCase();
  const { key, down } = state.sort ?? { key: "urgent", down: false };
  const groups = { late: [], soon: [], fine: [], idle: [] };
  for (const product of state.report.products) {
    if (`${product.name} ${product.sku}`.toLowerCase().includes(words)) groups[groupOf(product)].push(product);
  }
  if (state.filter !== "all") {
    for (const name of Object.keys(groups)) if (name !== state.filter) groups[name] = [];
  }
  for (const group of Object.values(groups)) {
    group.sort((a, b) => (down ? SORTS[key](b, a) : SORTS[key](a, b)));
  }
  return groups;
}

// ---------- Drawing the page ----------

function render(isNewFile = false) {
  $("work").hidden = $("settings").hidden = false;
  $("file-name").textContent = state.upload ? state.upload.name : "products.csv";
  $("use-sample").hidden = !state.upload;
  state.days = calendarDays();
  renderHeadline();
  renderSkipped();
  renderNumbers();
  renderDates();
  renderList(!isNewFile);
  renderCharts();
  // Say the new result once the slider has stopped
  clearTimeout(render.timer);
  render.timer = setTimeout(() => { $("announce").textContent = `${$("headline").textContent}. ${$("subline").textContent}`; }, 700);
}

function renderHeadline() {
  const { products } = state.report;
  const reorder = products.filter((product) => product.status === "REORDER");
  const late = reorder.filter((product) => product.missed_units > 0).length;
  const missed = reorder.reduce((sum, product) => sum + product.missed_units, 0);

  $("headline").textContent = reorder.length
    ? `${reorder.length} of ${count(products.length, "product")} ${reorder.length === 1 ? "needs" : "need"} ordering today`
    : "Nothing needs ordering today";
  if (!reorder.length) {
    $("subline").textContent = "Every product with sales has enough stock to reach its next delivery.";
  } else if (late) {
    $("subline").textContent = `${late} will sell out before a delivery can arrive, even if you order now. `
      + `That is about ${count(missed, "missed sale")}.`;
  } else {
    $("subline").textContent = "Order now and every delivery can arrive before the stock runs out.";
  }
}

function renderSkipped() {
  const { skipped } = state.report;
  $("skipped-button").hidden = !skipped.length;
  $("skipped-button").textContent = `${count(skipped.length, "row")} skipped`;
  $("skipped-rows").replaceChildren(...skipped.map((row) =>
    make("li", "", make("span", "", `Line ${row.line}`), make("strong", "", row.sku), make("span", "", row.reason))));
}

/** The key numbers along the top. */
function renderNumbers() {
  const { products } = state.report;
  const sum = (list, key) => list.reduce((total, product) => total + product[key], 0);
  const orders = products.filter((product) => product.order_quantity > 0);
  const late = products.filter((product) => product.missed_units > 0);
  const empty = products.filter((product) => product.on_hand === 0);
  const idle = products.filter((product) => product.status === "NO SALES");
  const numbers = [
    ["Need ordering", orders.length, `of ${count(products.length, "product")}`],
    ["Units to order", sum(orders, "order_quantity"), orders.length ? `across ${count(orders.length, "product")}` : "nothing today"],
    ["Out of stock now", empty.length, empty.length === 1 ? empty[0].name : empty.length ? `of ${count(products.length, "product")}` : "every product has stock", empty.length > 0],
    ["Sell out before delivery", late.length, late.length ? "even if you order now" : "every delivery is in time", late.length > 0],
    ["Sales you will miss", sum(late, "missed_units"), late.length ? "until those deliveries arrive" : "if you order today", late.length > 0],
    ["Not selling", idle.length, idle.length ? `${count(sum(idle, "on_hand"), "unit")} in stock` : "every product sells"],
  ];
  const holder = $("numbers");
  if (!holder.children.length) {
    holder.append(...numbers.map(([name]) => make("div", "", make("dt", "", name), make("dd", "value"), make("dd", "note"))));
  }
  numbers.forEach(([, value, note, isBad], index) => {
    const [, number, text] = holder.children[index].children;
    setNumber(number, value.toLocaleString("en"));
    number.classList.toggle("bad", Boolean(isBad));
    text.textContent = note;
  });
  $("download").disabled = false;
  $("copy").disabled = !orders.length;
}

/** The dates along the top of the calendar. The month is named when it changes. */
function renderDates() {
  const weeks = state.days / 7;
  const step = Math.max(1, Math.ceil((weeks * 62) / $("dates").clientWidth)); // leave room for the text
  let month = "";
  const labels = [];
  for (let week = 0; week < weeks; week += step) {
    const newMonth = dateIn(week * 7, { month: "short" });
    const label = make("span", "", newMonth === month ? dateIn(week * 7, { day: "numeric" }) : dateIn(week * 7));
    label.style.left = `${(week * 700) / state.days}%`;
    month = newMonth;
    labels.push(label);
  }
  $("dates").replaceChildren(...labels);
}

/** The list. Rows are reused, so a product that changes group travels to its new place. */
function renderList(animate = true) {
  const before = new Map();
  const canMove = animate && !calm.matches && rows.size <= 300;
  if (canMove) {
    for (const [sku, { row }] of rows) {
      if (row.isConnected) before.set(sku, row.getBoundingClientRect().top);
      row.getAnimations().forEach((animation) => animation.id === "move" && animation.cancel());
    }
  }

  const groups = visibleGroups();
  const visible = Object.values(groups).flat();
  const bodies = Object.entries(groups).filter(([, products]) => products.length).map(([name, products]) => {
    const [title, note] = GROUPS[name];
    const head = make("th", "", make("strong", "", title), make("span", "", note));
    head.colSpan = 4;
    head.scope = "rowgroup";
    return make("tbody", "", make("tr", "group", head), ...products.map((product) => updateRow(product, name)));
  });
  const table = $("heads").closest("table");
  table.querySelectorAll("tbody").forEach((body) => body.remove());
  table.append(...bodies);

  for (const button of $("heads").querySelectorAll("[data-sort]")) {
    const head = button.closest("th");
    if (state.sort?.key === button.dataset.sort) {
      head.setAttribute("aria-sort", state.sort.down ? "descending" : "ascending");
    } else {
      head.removeAttribute("aria-sort");
    }
  }
  $("empty").hidden = visible.length > 0;
  renderFilters();

  if (visible.length && !visible.some((product) => product.sku === state.selected)) {
    state.selected = visible[0].sku;
  }
  moveCursor(!animate);
  if (findProduct(state.selected)) renderDetail();

  // Start each row where it was, then let it glide to where it is now
  for (const [sku, top] of before) {
    const { row } = rows.get(sku);
    const distance = row.isConnected ? top - row.getBoundingClientRect().top : 0;
    if (Math.abs(distance) < 1) continue;
    row.animate([{ transform: `translateY(${distance}px)` }, { transform: "none" }],
      { id: "move", duration: 280, easing: "cubic-bezier(.77, 0, .175, 1)" });
  }
}

/** The filters above the list and beside the ring always agree. */
function renderFilters() {
  const amounts = groupAmounts();
  for (const button of document.querySelectorAll("[data-filter]")) {
    const name = button.dataset.filter;
    if (button.parentElement === $("filters")) button.lastElementChild.textContent = name === "all" ? state.report.products.length : amounts[name];
    button.setAttribute("aria-pressed", String(name === state.filter));
  }
}
function groupAmounts() {
  const amounts = { late: 0, soon: 0, fine: 0, idle: 0 };
  for (const product of state.report.products) amounts[groupOf(product)] += 1;
  return amounts;
}
function setFilter(name) {
  state.filter = name;
  renderList();
}

/** Make the row of a product, or bring its old row up to date. */
function updateRow(product, group) {
  let parts = rows.get(product.sku);
  if (!parts) {
    const button = make("button", "name", product.name, " ", make("small", "", product.sku));
    button.type = "button";
    const bars = Object.fromEntries(["stock", "gap", "plan", "safety", "arrival"].map((name) => [name, make("i", name)]));
    const track = make("div", "track", ...Object.values(bars));
    track.setAttribute("aria-hidden", "true"); // the same facts are in the other columns and the panel
    const end = make("td", "number end");
    const row = make("tr", "",
      make("td", "", button),
      make("td", "number days", product.cover_text || "–"),
      make("td", "cal", track),
      end);
    row.dataset.sku = product.sku;
    parts = { row, button, bars, end };
    rows.set(product.sku, parts);
  }

  const { row, bars, end } = parts;
  row.className = group === "fine" || group === "idle" ? "item quiet" : "item";
  if (product.order_quantity) {
    if (!end.querySelector(".label")) end.replaceChildren(make("span", "label", make("b")));
    const text = product.order_quantity.toLocaleString("en");
    setNumber(end.querySelector("b"), text);
    end.firstChild.dataset.length = lengthOf(text);
  } else {
    end.replaceChildren(make("span", "later", nextStep(product)));
  }

  // The calendar: stock, then a gap if it runs out too soon, then what the order adds
  const { days_of_cover: cover, lead_time_days: lead, daily_units: daily } = product;
  const place = (bar, from, to) => {
    const percent = (day) => Math.min(100, Math.max(0, (day / state.days) * 100));
    bar.style.clipPath = `inset(0 ${100 - percent(to)}% 0 ${percent(from)}%)`;
  };
  const sells = cover !== null;
  const lasts = product.order_quantity ? lead + (product.on_arrival + product.order_quantity) / daily : 0;
  place(bars.stock, 0, sells ? cover : state.days);
  place(bars.gap, sells ? cover : 0, sells ? Math.max(cover, lead) : 0);
  place(bars.plan, sells ? Math.max(cover, lead) : 0, lasts);
  place(bars.safety, lead, sells ? product.limit : lead);
  bars.arrival.style.transform = `translateX(${Math.min(100, (lead / state.days) * 100)}%)`;
  bars.arrival.hidden = !product.order_quantity;
  bars.stock.parentElement.classList.toggle("beyond", sells && Math.max(cover, lasts) > state.days);
  return row;
}

/** What to show in place of an order quantity. */
function nextStep(product) {
  if (product.status === "NO SALES") return `${product.on_hand.toLocaleString("en")} in stock`;
  return `${isFar(product.order_in_days) ? "" : "by "}${when(product.order_in_days)}`;
}

/** Long numbers are set smaller, so they fit their label. */
const lengthOf = (text) => (text.length > 9 ? "huge" : text.length > 6 ? "long" : "short");

// ---------- The charts ----------

const drawRisk = createRiskMap($("risk-map"), {
  onSafety: (days) => changeSetting("safety", days),
  onPoint: (sku, event) => showTip(sku, event),
  onPick: (sku) => goTo(sku),
});
const drawRace = createRace($("race"), {
  dateIn,
  onRead(day, nothing, plan) {
    $("race-nothing").textContent = nothing.toLocaleString("en");
    $("race-plan").textContent = plan.toLocaleString("en");
    $("race-day").textContent = day === 0 ? "Today" : `By ${dateIn(day)}`;
  },
});
const drawRing = createRing($("ring"));
const drawWeeks = createWeeks($("weeks"));
const drawOrders = createOrders($("orders"), { onPick: (sku) => goTo(sku) });

function renderCharts() {
  const { products, safety_days: safety } = state.report;
  const ahead = lookAhead(products, state.report, state.days);
  drawRisk({ products, safety, tone: groupOf, selected: state.selected });
  drawRace({ ahead, days: state.days });
  const saved = ahead.nothing.missed[state.days] - ahead.plan.missed[state.days];
  $("race-title").textContent = saved
    ? `Ordering on time saves ${count(saved, "sale")} by ${dateIn(state.days)}`
    : "No sales are at risk";

  // Status
  const amounts = groupAmounts();
  drawRing(Object.entries(amounts).map(([group, amount]) => ({ group, amount })));
  $("ring-total").textContent = products.length.toLocaleString("en");
  if (!$("status-list").children.length) {
    $("status-list").append(...Object.keys(GROUPS).map((name) => {
      const button = make("button", name, make("i"), make("span", "", GROUPS[name][0]), make("b"));
      button.type = "button";
      button.dataset.filter = name;
      return button;
    }));
    renderFilters();
  }
  for (const button of $("status-list").children) button.lastElementChild.textContent = amounts[button.dataset.filter].toLocaleString("en");

  // Products running out: eight weeks, and everything after them
  const weeks = Array.from({ length: 9 }, (_, week) => ({ label: week === 0 ? "Now" : week === 8 ? "Later" : dateIn(week * 7), late: 0, other: 0 }));
  for (const product of products) {
    if (product.days_of_cover === null) continue;
    const week = weeks[Math.min(8, Math.floor(product.days_of_cover / 7))];
    week[product.missed_units > 0 ? "late" : "other"] += 1;
  }
  drawWeeks(weeks);

  const hidden = drawOrders(products, groupOf);
  $("orders-title").textContent = amounts.late + amounts.soon === 0 ? "Nothing to order today"
    : `Units, largest first. Red is already late${hidden > 0 ? `. ${hidden.toLocaleString("en")} more in the list below` : ""}`;
}

/** Show a product in the list, from any chart. */
function goTo(sku) {
  showTip(null);
  if ($("search").value || state.filter !== "all") {
    $("search").value = "";
    state.filter = "all";
    renderList(false);
  }
  select(sku);
  if (small.matches) {
    $("detail").showModal();
    return;
  }
  const { row, button } = rows.get(sku);
  button.focus({ preventScroll: true });
  row.scrollIntoView({ block: "center", behavior: calm.matches ? "instant" : "smooth" });
}

for (const id of ["filters", "status-list"]) {
  $(id).addEventListener("click", (event) => {
    const button = event.target.closest("[data-filter]");
    if (!button) return;
    const name = button.dataset.filter;
    setFilter(id === "status-list" && name === state.filter ? "all" : name); // a second click clears it
  });
}

// ---------- The selected product ----------

function select(sku, isKeyboard = false) {
  state.selected = sku;
  drawRisk({ selected: sku });
  moveCursor(isKeyboard);
  renderDetail(isKeyboard);
  const product = findProduct(sku);
  $("announce").textContent = `${product.name}. ${$("answer-word").textContent} ${$("answer").textContent}. ${$("reason").textContent}`;
}

/** Slide the highlight to the selected row. */
function moveCursor(jump = false) {
  const row = rows.get(state.selected)?.row;
  const cursor = $("cursor");
  cursor.hidden = !row?.isConnected;
  for (const [sku, { button }] of rows) button.setAttribute("aria-current", String(sku === state.selected));
  if (cursor.hidden) return;
  cursor.classList.toggle("still", jump);
  // offsetTop ignores the glide animation, so this is where the row will end up
  cursor.style.transform = `translateY(${row.offsetTop + row.offsetParent.offsetTop}px)`;
  cursor.style.height = `${row.offsetHeight}px`;
}

function renderDetail(jump = false) {
  const product = findProduct(state.selected);
  const order = product.order_quantity;
  $("ticket").classList.toggle("buy", order > 0);
  $("detail-name").textContent = product.name;
  $("detail-sku").textContent = product.sku;
  const [word, answer] = order ? ["Order today", order.toLocaleString("en")]
    : product.status === "NO SALES" ? ["Nothing to order", ""]
    : [isFar(product.order_in_days) ? "Order" : "Order by", when(product.order_in_days)];
  $("answer").dataset.length = lengthOf(order ? answer : "");
  $("answer-word").textContent = word;
  if (jump) $("answer").textContent = answer;
  else setNumber($("answer"), answer);
  $("reason").textContent = explain(product);
  renderSum(product);
  $("forecast").hidden = product.status === "NO SALES";
  if (product.status !== "NO SALES") renderForecast(product, jump);
}

function explain(product) {
  if (product.status === "NO SALES") return "None sold a day, so this stock never runs out.";
  if (product.missed_units > 0) {
    const gap = count(Math.ceil(product.lead_time_days - product.days_of_cover), "day");
    return product.on_hand === 0
      ? `Already out of stock, and a delivery takes ${gap}.`
      : `Sells out on ${dateIn(product.days_of_cover)}, then ${gap} with nothing to sell.`;
  }
  if (product.status === "REORDER") return "A delivery can arrive in time, but it uses up some of the safety days.";
  return product.order_in_days === 0
    ? "Exactly enough for the delivery and the safety days, with none to spare."
    : "Until then there is enough for the delivery and all the safety days.";
}

/** The sum behind the decision, line by line. */
function renderSum(product) {
  const lines = [];
  const add = (term, result, how) =>
    lines.push(make("div", "", make("dt", "", term), make("dd", "how", how), make("dd", "", result)));
  const { on_hand: stock, daily_units: daily, lead_time_days: lead, limit } = product;
  const { safety_days: safety, cover_days: cover } = state.report;

  if (product.status === "NO SALES") {
    add("In stock", stock.toLocaleString("en"), "Keep selling this product?");
  } else {
    const left = exactDays(product.days_of_cover, limit);
    const isLow = product.status === "REORDER";
    add("Days left", left, `${exact(stock)} in stock ÷ ${exact(daily)} a day`);
    add("Limit", String(limit), `${lead} for delivery + ${safety} safety`);
    add("Status", isLow ? "Reorder" : "OK", `${left} is ${isLow ? "below" : "not below"} ${limit}`);
    if (isLow) {
      add("On arrival", exact(product.on_arrival), product.missed_units > 0
        ? "stock runs out first"
        : `${exact(stock)} − ${exact(daily)} a day × ${lead} days`);
      add("Order", product.order_quantity.toLocaleString("en"),
        `${exact(daily)} a day × ${cover} days − ${exact(product.on_arrival)}`);
    }
    if (product.missed_units > 0) {
      add("Missed sales", product.missed_units.toLocaleString("en"),
        `${exact(daily)} a day × ${lead} days − ${exact(stock)}`);
    }
  }
  $("sum").replaceChildren(...lines);
}

// ---------- The forecast chart ----------

const CHART = { width: 344, top: 32, bottom: 140 };
const forecast = { shape: null, frame: 0, lastDay: 1, stockOn: () => 0, y: () => 0, day: 0 };

/** Draw the stock for each day. The old shape bends into the new one. */
function renderForecast(product, jump) {
  const { on_hand: stock, daily_units: daily, lead_time_days: lead, order_quantity: order, days_of_cover: cover } = product;
  const refilled = product.on_arrival + order;
  const lastDay = Math.max(1, order ? lead + refilled / daily : cover);
  const most = Math.max(stock, order ? refilled : 0, 1);
  const x = (day) => (day / lastDay) * CHART.width;
  const y = (units) => CHART.bottom - (units / most) * (CHART.bottom - CHART.top);
  const isLate = product.missed_units > 0;
  const stockEnds = order && !isLate ? lead : cover;       // black until the delivery, or until it is empty
  const planStarts = order ? lead : lastDay;
  const eventDay = order ? lead : product.order_in_days;   // the day that matters

  // Always the same list of numbers, so any product can bend into any other
  const shape = [
    y(stock), x(stockEnds), y(order && !isLate ? product.on_arrival : 0),
    x(planStarts), y(order ? refilled : 0), x(lastDay),
    x(isLate ? cover : planStarts), x(planStarts), x(eventDay),
  ];
  Object.assign(forecast, {
    lastDay, y,
    stockOn: (day) => Math.max(0, order && day >= lead ? refilled - daily * (day - lead) : stock - daily * day),
  });

  const atRight = x(eventDay) > CHART.width * 0.55;
  const text = $("c-event-text");
  text.textContent = order ? lead ? `Delivery on ${dateIn(lead)}` : "Delivery today" : `Order ${isFar(eventDay) ? "" : "by "}${when(eventDay)}`;
  text.setAttribute("x", x(eventDay) + (atRight ? -7 : 7));
  text.setAttribute("text-anchor", atRight ? "end" : "start");
  $("c-end").textContent = `Empty ${when(lastDay)}`;
  $("forecast-title").textContent = order ? "Stock if you order today" : "Stock if you order nothing";
  $("chart").setAttribute("aria-label", `${$("forecast-title").textContent}. ${text.textContent}. ${$("c-end").textContent}. `
    + "Use the left and right arrow keys to read each day.");
  hideDay();

  cancelAnimationFrame(forecast.frame);
  const from = forecast.shape;
  if (!from || jump || calm.matches) {
    drawForecast(shape);
    return;
  }
  const start = performance.now();
  const step = (now) => {
    const time = Math.min(1, Math.max(0, (now - start) / 260));
    const eased = 1 - (1 - time) ** 3;
    drawForecast(shape.map((value, index) => from[index] + (value - from[index]) * eased));
    if (time < 1) forecast.frame = requestAnimationFrame(step);
  };
  forecast.frame = requestAnimationFrame(step);
}

function drawForecast(shape) {
  forecast.shape = shape;
  const [stockTop, stockX, stockY, planX, planTop, endX, gapFrom, gapTo, eventX] = shape;
  const { bottom } = CHART;
  $("c-stock").setAttribute("points", `0,${bottom} 0,${stockTop} ${stockX},${stockY} ${stockX},${bottom}`);
  $("c-plan").setAttribute("points", `${planX},${bottom} ${planX},${planTop} ${endX},${bottom}`);
  $("c-stock-line").setAttribute("points", `0,${stockTop} ${stockX},${stockY}`);
  $("c-plan-line").setAttribute("points", `${planX},${planTop} ${endX},${bottom}`);
  $("c-plan-line").style.visibility = endX - planX < 0.5 ? "hidden" : "visible";
  $("c-gap").setAttribute("x", gapFrom);
  $("c-gap").setAttribute("width", Math.max(0, gapTo - gapFrom));
  $("c-gap").style.visibility = gapTo - gapFrom < 0.5 ? "hidden" : "visible";
  for (const line of $("chart").querySelectorAll(".c-event")) {
    line.setAttribute("x1", eventX);
    line.setAttribute("x2", eventX);
  }
}

/** Read out one day of the forecast. */
function showDay(day) {
  forecast.day = Math.min(Math.floor(forecast.lastDay), Math.max(0, day));
  const units = Math.round(forecast.stockOn(forecast.day));
  const x = (forecast.day / forecast.lastDay) * CHART.width;
  const [line, dot] = $("c-cross").children;
  line.setAttribute("x1", x);
  line.setAttribute("x2", x);
  dot.setAttribute("cx", x);
  dot.setAttribute("cy", forecast.y(units));
  $("c-cross").setAttribute("visibility", "visible");
  $("forecast-day").textContent = `${forecast.day === 0 ? "Today" : dateIn(forecast.day)}: ${units.toLocaleString("en")} left`;
}
function hideDay() {
  forecast.day = 0;
  $("c-cross").setAttribute("visibility", "hidden");
  $("forecast-day").textContent = "";
}

$("chart").addEventListener("pointermove", (event) => {
  const box = $("chart").getBoundingClientRect();
  showDay(Math.round(((event.clientX - box.left) / box.width) * forecast.lastDay));
});
$("chart").addEventListener("pointerleave", hideDay);
$("chart").addEventListener("focus", () => showDay(0));
$("chart").addEventListener("blur", hideDay);
$("chart").addEventListener("keydown", (event) => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  if (!step) return;
  event.preventDefault();
  showDay(forecast.day + step);
});

// ---------- The list ----------

$("list").addEventListener("click", (event) => {
  const row = event.target.closest(".item");
  if (!row) return;
  const isButton = event.target.closest("button");
  if (!isButton && String(getSelection())) return; // selecting text is not a click
  select(row.dataset.sku);
  if (small.matches) {
    row.querySelector(".name").focus(); // the sheet gives focus back to this when it closes
    $("detail").showModal();
  }
});

// Up and down arrows move through the list, with no animation to wait for
$("list").addEventListener("keydown", (event) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  const row = event.target.closest(".item");
  if (!step || !row) return;
  event.preventDefault();
  const items = [...document.querySelectorAll(".item")];
  const next = items[items.indexOf(row) + step];
  if (!next) return;
  next.querySelector(".name").focus();
  if (!small.matches) select(next.dataset.sku, true);
});

$("heads").addEventListener("click", (event) => {
  const key = event.target.dataset.sort;
  if (!key) return;
  // First click: the most useful end. Second: the other end. Third: back to most urgent first
  const first = key === "order";
  if (state.sort?.key !== key) state.sort = { key, down: first };
  else state.sort = state.sort.down === first ? { key, down: !first } : null;
  renderList();
});

$("search").addEventListener("input", () => renderList(false));

// A line follows the pointer across the calendar and names the day
$("list").addEventListener("pointermove", (event) => {
  const track = event.target.closest(".item")?.querySelector(".track").getBoundingClientRect();
  const isOver = event.pointerType === "mouse" && track && event.clientX >= track.left && event.clientX < track.right;
  $("day-tag").hidden = $("dayline").hidden = !isOver;
  if (!isOver) return;
  const list = $("list").getBoundingClientRect();
  const tables = $("list").querySelectorAll("tbody");
  const x = event.clientX - track.left;
  const day = Math.floor((x / track.width) * state.days);
  $("day-tag").textContent = day === 0 ? "Today" : dateIn(day);
  $("day-tag").style.transform = `translateX(${Math.min(x, track.width - $("day-tag").offsetWidth)}px)`;
  $("dayline").style.transform = `translateX(${event.clientX - list.left}px)`;
  $("dayline").style.top = `${tables[0].getBoundingClientRect().top - list.top}px`;
  $("dayline").style.height = `${tables[tables.length - 1].getBoundingClientRect().bottom - tables[0].getBoundingClientRect().top}px`;
});
$("list").addEventListener("pointerleave", () => { $("day-tag").hidden = $("dayline").hidden = true; });

// ---------- The sheet on small screens ----------

$("close").addEventListener("click", () => $("detail").close());
$("detail").addEventListener("click", (event) => {
  if (event.target === $("detail") && $("detail").open) { // a click outside the sheet lands on the dialog itself
    const box = $("detail").getBoundingClientRect();
    if (event.clientY < box.top) $("detail").close();
  }
});
small.addEventListener("change", () => {
  if ($("detail").open) $("detail").close();
});

let resizing = 0;
addEventListener("resize", () => {
  cancelAnimationFrame(resizing);
  resizing = requestAnimationFrame(() => {
    if (!state.report) return;
    renderDates();
    moveCursor(true);
  });
});

// ---------- Settings ----------

function showSettings(safety, cover) {
  $("reset").hidden = safety === DEFAULTS.safety && cover === DEFAULTS.cover;
  for (const [id, value] of [["safety", safety], ["cover", cover]]) {
    if (document.activeElement !== $(id) || $(id).value !== "") $(id).value = value;
    $(`${id}-range`).value = value;
  }
}

/** Use a new setting. An order must last at least as long as the safety days, so one can push the other. */
function changeSetting(id, value) {
  const amount = Math.min(365, Math.max(LEAST[id], Math.round(Number(value))));
  state.wish[id] = amount; // the pushed setting returns to its own wish when there is room again
  if (id === "safety") showSettings(amount, Math.max(amount, state.wish.cover));
  else showSettings(Math.min(amount, state.wish.safety), amount);
  // At most one request for each frame, so the rows keep up with the slider
  cancelAnimationFrame(changeSetting.frame);
  changeSetting.frame = requestAnimationFrame(() => load(state.wanted));
}

for (const id of ["safety", "cover"]) {
  const range = $(`${id}-range`);
  range.addEventListener("input", () => changeSetting(id, range.value));
  range.addEventListener("pointerdown", () => document.body.classList.add("dragging"));
  range.addEventListener("dblclick", () => changeSetting(id, DEFAULTS[id]));
  $(id).addEventListener("change", () => changeSetting(id, $(id).value === "" ? DEFAULTS[id] : $(id).value));
  $(id).addEventListener("focus", () => $(id).select());
}
$("reset").addEventListener("click", () => {
  state.wish = { ...DEFAULTS };
  changeSetting("safety", DEFAULTS.safety);
  $("safety").focus({ preventScroll: true }); // this button is about to disappear
});
for (const type of ["pointerup", "pointercancel"]) {
  addEventListener(type, () => document.body.classList.remove("dragging"));
}

// ---------- Files and the order ----------

$("open").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", () => {
  openFile($("file").files[0]);
  $("file").value = ""; // so the same file can be opened again after a fix
});
$("use-sample").addEventListener("click", () => {
  $("open").focus(); // this button is about to disappear
  load(null);
});

$("download").addEventListener("click", () => {
  const link = make("a");
  link.href = URL.createObjectURL(new Blob([state.report.report_csv], { type: "text/csv" }));
  link.download = "reorder_report.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

$("copy").addEventListener("click", async () => {
  const orders = state.report.products.filter((product) => product.order_quantity > 0);
  const lines = orders.map((product) => [product.sku, product.name, product.order_quantity].join("\t"));
  let message = `Copied ${count(orders.length, "product")}`;
  try {
    await navigator.clipboard.writeText(["SKU\tProduct\tOrder", ...lines].join("\n"));
  } catch {
    message = "Copying is blocked";
  }
  setNumber($("copy-text"), message);
  $("announce").textContent = message;
  clearTimeout($("copy").timer);
  $("copy").timer = setTimeout(() => setNumber($("copy-text"), "Copy order list"), 2200);
});

// Drop a file anywhere on the page
let dragDepth = 0; // dragenter also fires for every element inside the page
addEventListener("dragenter", (event) => {
  if (!event.dataTransfer.types.includes("Files")) return;
  dragDepth += 1;
  $("drop").hidden = false;
});
addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) $("drop").hidden = true;
});
addEventListener("dragover", (event) => event.preventDefault());
addEventListener("drop", (event) => {
  event.preventDefault();
  dragDepth = 0;
  $("drop").hidden = true;
  openFile(event.dataTransfer.files[0]);
});

showSettings(DEFAULTS.safety, DEFAULTS.cover);
load(null);
