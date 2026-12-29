// The charts. Each one is drawn as SVG at its real size, so text and lines stay sharp.

/** Make a part of an SVG drawing. */
export function draw(tag, attributes = {}, text) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  if (text !== undefined) element.textContent = text;
  return element;
}
const set = (element, attributes) => {
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
};
const path = (points) => points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");

/** Redraw a chart when its size changes. */
function onResize(svg, redraw) {
  new ResizeObserver(() => {
    if (svg.clientWidth) redraw(svg.clientWidth, svg.clientHeight);
  }).observe(svg);
}

/** Round steps for an axis, such as 0, 10, 20. */
function steps(most, wanted) {
  const rough = most / wanted;
  const power = 10 ** Math.floor(Math.log10(rough || 1));
  const step = Math.max(1, [1, 2, 5, 10].find((size) => size * power >= rough) * power);
  return Array.from({ length: Math.floor(most / step) + 1 }, (_, i) => i * step);
}

// ---------- Risk map ----------

/**
 * Every product as a circle: delivery time across, days of stock up.
 * Below the diagonal the stock runs out before a delivery. The amber band is the safety days,
 * and its edge can be dragged.
 */
export function createRiskMap(svg, { onSafety, onPoint, onPick }) {
  const MOST = 600;
  const zones = { late: draw("path", { class: "zone-late" }), soon: draw("path", { class: "zone-soon" }) };
  const axes = draw("g", { class: "axes" });
  const line = draw("path", { class: "risk-line" });
  const edge = draw("path", { class: "risk-edge" });
  const grab = draw("path", { class: "risk-grab" });
  const handle = draw("g", { class: "risk-handle" });
  handle.append(draw("rect", { x: -22, y: -12, width: 44, height: 24, rx: 12 }), draw("text", { "text-anchor": "middle", y: 4.5 }));
  const circles = draw("g");
  svg.append(zones.soon, zones.late, axes, line, edge, circles, grab, handle);
  const known = new Map();
  let data = null, scale = null;

  function redraw(width = svg.clientWidth, height = svg.clientHeight) {
    if (!data || !width) return;
    set(svg, { viewBox: `0 0 ${width} ${height}` });
    const { products, safety, tone } = data;
    const [left, right, top, bottom] = [30, width - 8, 8, height - 38];
    const mostX = Math.max(10, ...products.map((product) => product.lead_time_days)) * 1.08;
    const mostY = Math.max(mostX + safety + 6, Math.min(mostX * 2, Math.max(...products.map((product) => product.days_of_cover ?? 0)) * 1.08));
    const x = (day) => left + (day / mostX) * (right - left);
    const y = (day) => bottom - (Math.min(day, mostY) / mostY) * (bottom - top);
    scale = { mostX, mostY, left, right, top, bottom, x, y };

    set(zones.late, { d: `${path([[x(0), y(0)], [x(mostX), y(mostX)], [x(mostX), y(0)]])}Z` });
    set(zones.soon, { d: `${path([[x(0), y(0)], [x(0), y(safety)], [x(mostX), y(mostX + safety)], [x(mostX), y(mostX)]])}Z` });
    set(line, { d: path([[x(0), y(0)], [x(mostX), y(mostX)]]) });
    const top2 = path([[x(0), y(safety)], [x(mostX), y(mostX + safety)]]);
    set(edge, { d: top2 });
    set(grab, { d: top2 });
    const at = mostX * 0.055;
    set(handle, { transform: `translate(${x(at)} ${y(at + safety)})` });
    handle.lastChild.textContent = `+${safety}`;

    axes.replaceChildren(
      ...steps(mostY, 5).slice(1).flatMap((day) => [
        draw("line", { x1: left, x2: right, y1: y(day), y2: y(day) }),
        draw("text", { x: left - 10, y: y(day) + 4, "text-anchor": "end" }, String(day))]),
      ...steps(mostX, Math.max(3, Math.min(8, width / 110))).map((day) => draw("text", { x: x(day), y: bottom + 20, "text-anchor": "middle" }, String(day))),
      draw("text", { class: "axis-name", x: right, y: bottom + 35, "text-anchor": "end" }, "Days a delivery takes"),
      draw("text", { class: "axis-name", x: left + 8, y: top + 10 }, "Days of stock left"));

    const shown = products.filter((product) => product.days_of_cover !== null).slice(0, MOST);
    const fastest = Math.max(...shown.map((product) => product.daily_units), 1);
    const biggest = Math.min(20, width / 28);
    const present = new Set();
    // Big circles first, so small ones stay on top and can be reached
    for (const product of [...shown].sort((a, b) => b.daily_units - a.daily_units)) {
      let circle = known.get(product.sku);
      if (!circle) {
        circle = draw("g", { class: "bubble" });
        circle.append(draw("circle", {}));
        circle.dataset.sku = product.sku;
        circle.style.transitionDelay = `${Math.min(500, known.size * 18)}ms`;
        known.set(product.sku, circle);
      }
      present.add(product.sku);
      circle.setAttribute("class", `bubble ${tone(product)}${data.selected === product.sku ? " chosen" : ""}`);
      circle.style.transform = `translate(${x(product.lead_time_days)}px, ${y(product.days_of_cover)}px)`;
      circle.firstChild.setAttribute("r", Math.max(4.5, Math.sqrt(product.daily_units / fastest) * biggest));
      circles.append(circle);
    }
    for (const [sku, circle] of known) if (!present.has(sku)) { circle.remove(); known.delete(sku); }
  }

  // Drag the edge of the band to change the safety days
  let dragging = false;
  const drag = (event) => {
    const box = svg.getBoundingClientRect();
    const across = ((event.clientX - box.left - scale.left) / (scale.right - scale.left)) * scale.mostX;
    const up = ((scale.bottom - (event.clientY - box.top)) / (scale.bottom - scale.top)) * scale.mostY;
    onSafety(Math.min(60, Math.max(0, Math.round(up - Math.max(0, across)))));
  };
  for (const part of [grab, handle]) {
    part.addEventListener("pointerdown", (event) => {
      dragging = true;
      svg.setPointerCapture(event.pointerId);
      svg.classList.add("dragging");
      event.preventDefault();
    });
  }
  svg.addEventListener("pointermove", (event) => {
    if (dragging) return drag(event);
    const bubble = event.target.closest(".bubble");
    onPoint(bubble?.dataset.sku ?? null, event);
  });
  for (const type of ["pointerup", "pointercancel"]) svg.addEventListener(type, () => {
    dragging = false;
    svg.classList.remove("dragging");
  });
  svg.addEventListener("pointerleave", () => onPoint(null));
  svg.addEventListener("click", (event) => {
    const bubble = event.target.closest(".bubble");
    if (bubble) onPick(bubble.dataset.sku);
  });
  onResize(svg, redraw);
  return (next) => { data = { ...data, ...next }; redraw(); };
}

// ---------- Missed sales: the two futures against each other ----------

export function createRace(svg, { dateIn, onRead }) {
  const gradient = draw("linearGradient", { id: "loss", x1: 0, x2: 0, y1: 0, y2: 1 });
  gradient.append(draw("stop", { offset: 0, class: "loss-top" }), draw("stop", { offset: 1, class: "loss-end" }));
  const defs = draw("defs");
  defs.append(gradient);
  const axes = draw("g", { class: "axes" });
  const area = draw("path", { class: "race-area", fill: "url(#loss)" });
  const nothing = draw("path", { class: "race-line nothing", pathLength: 1 });
  const plan = draw("path", { class: "race-line plan", pathLength: 1 });
  const cross = draw("line", { class: "race-cross" });
  const dots = [draw("circle", { r: 5, class: "race-dot nothing" }), draw("circle", { r: 5, class: "race-dot plan" })];
  svg.append(defs, axes, area, nothing, plan, cross, ...dots);
  let data = null, scale = null, day = null;

  function redraw(width = svg.clientWidth, height = svg.clientHeight) {
    if (!data || !width) return;
    set(svg, { viewBox: `0 0 ${width} ${height}` });
    const { ahead, days } = data;
    const [left, right, top, bottom] = [0, width - 8, 16, height - 28];
    const most = Math.max(1, ahead.nothing.missed[days]) * 1.06;
    const x = (at) => left + (at / days) * (right - left);
    const y = (value) => bottom - (value / most) * (bottom - top);
    scale = { x, y };
    const upper = ahead.nothing.missed.map((value, at) => [x(at), y(value)]);
    const lower = ahead.plan.missed.map((value, at) => [x(at), y(value)]);
    set(area, { d: `${path(upper)}${path([...lower].reverse()).replace("M", "L")}Z` });
    set(nothing, { d: path(upper) });
    set(plan, { d: path(lower) });
    set(cross, { y1: top, y2: bottom });
    axes.replaceChildren(
      ...steps(most, 4).slice(1).flatMap((value) => [
        draw("line", { x1: left, x2: right, y1: y(value), y2: y(value) }),
        draw("text", { x: left, y: y(value) - 6 }, value.toLocaleString("en"))]),
      ...[0, 0.25, 0.5, 0.75, 1].map((part) => draw("text", {
        x: x(days * part), y: height - 6, "text-anchor": part === 0 ? "start" : part === 1 ? "end" : "middle",
      }, part === 0 ? "Today" : dateIn(days * part))));
    read(day);
  }

  /** Show one day. The last day is shown when nobody is pointing. */
  function read(next) {
    day = next;
    if (!scale) return;
    const at = day ?? data.days;
    const values = [data.ahead.nothing.missed[at], data.ahead.plan.missed[at]];
    set(cross, { x1: scale.x(at), x2: scale.x(at), visibility: day === null ? "hidden" : "visible" });
    dots.forEach((dot, i) => set(dot, { cx: scale.x(at), cy: scale.y(values[i]) }));
    onRead(at, ...values);
  }
  svg.addEventListener("pointermove", (event) => {
    const box = svg.getBoundingClientRect();
    read(Math.min(data.days, Math.max(0, Math.round(((event.clientX - box.left) / box.width) * data.days))));
  });
  svg.addEventListener("pointerleave", () => read(null));
  svg.addEventListener("focus", () => read(data.days));
  svg.addEventListener("blur", () => read(null));
  svg.addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    read(Math.min(data.days, Math.max(0, (day ?? data.days) + step)));
  });
  onResize(svg, redraw);
  return (next) => { data = next; day = null; redraw(); };
}

// ---------- Status ring ----------

/** A ring with one part for each status. parts: [{ group, amount }] */
export function createRing(svg) {
  const R = 50, AROUND = 2 * Math.PI * R;
  const arcs = new Map();
  return (parts) => {
    const total = parts.reduce((sum, part) => sum + part.amount, 0) || 1;
    let start = 0;
    for (const { group, amount } of parts) {
      let arc = arcs.get(group);
      if (!arc) {
        arc = draw("circle", { class: group, cx: 60, cy: 60, r: R, transform: "rotate(-90 60 60)" });
        arcs.set(group, arc);
        svg.append(arc);
      }
      const length = (amount / total) * AROUND;
      const gap = amount && amount < total ? 2.5 : 0; // a little space between the parts
      arc.style.strokeDasharray = `${Math.max(0, length - gap)} ${AROUND}`;
      arc.style.strokeDashoffset = -start;
      start += length;
    }
  };
}

// ---------- Weeks: how many products run out in each ----------

/** weeks: [{ label, late, other }]. The columns are plain elements, so they grow with CSS. */
export function createWeeks(holder) {
  return (weeks) => {
    const most = Math.max(1, ...weeks.map((week) => week.late + week.other));
    while (holder.children.length < weeks.length) {
      const column = document.createElement("div");
      for (const name of ["total", "bar other", "bar late", "label"]) {
        const part = document.createElement("span");
        part.className = name;
        column.append(part);
      }
      holder.append(column);
    }
    while (holder.children.length > weeks.length) holder.lastChild.remove();
    weeks.forEach(({ label, late, other }, index) => {
      const [total, otherBar, lateBar, name] = holder.children[index].children;
      total.textContent = late + other || "";
      otherBar.style.height = `calc((100% - 44px) * ${other / most})`;
      lateBar.style.height = `calc((100% - 44px) * ${late / most})`;
      name.textContent = label;
    });
    holder.setAttribute("aria-label", weeks.map((week) => `${week.label}: ${week.late + week.other} running out, ${week.late} before a delivery`).join(". "));
  };
}

// ---------- Orders: the largest first ----------

export function createOrders(holder, { onPick, most = 8 }) {
  const lines = new Map();
  holder.addEventListener("click", (event) => {
    const line = event.target.closest("button");
    if (line) onPick(line.dataset.sku);
  });
  return (products, tone) => {
    const orders = products.filter((product) => product.order_quantity > 0).sort((a, b) => b.order_quantity - a.order_quantity);
    const shown = orders.slice(0, most);
    const largest = shown[0]?.order_quantity ?? 1;
    const present = new Set(shown.map((product) => product.sku));
    for (const [sku, line] of lines) if (!present.has(sku)) { line.remove(); lines.delete(sku); }
    for (const product of shown) {
      let line = lines.get(product.sku);
      if (!line) {
        line = document.createElement("button");
        line.type = "button";
        line.dataset.sku = product.sku;
        for (const name of ["name", "rail", "amount"]) {
          const part = document.createElement("span");
          part.className = name;
          line.append(part);
        }
        line.children[1].append(document.createElement("i"));
        lines.set(product.sku, line);
      }
      line.children[0].textContent = product.name;
      line.children[1].firstChild.className = tone(product);
      line.children[1].firstChild.style.transform = `scaleX(${product.order_quantity / largest})`;
      line.children[2].textContent = product.order_quantity.toLocaleString("en");
      holder.append(line);
    }
    return orders.length - shown.length;
  };
}
