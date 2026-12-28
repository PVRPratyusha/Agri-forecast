const $ = id => document.getElementById(id);
const START = {india: ["Punjab", "Ludhiana", "rice"], us: ["IA", "Story County", "corn"]};
const TWIN = {corn: "maize", maize: "corn"};  // the same crop under each country's name
const PLURAL = {sugarbeets: "sugar beets", soybean: "soybeans", groundnut: "groundnuts", chickpea: "chickpeas"};
const TINT = {corn: "#ffe9a0", maize: "#ffe9a0", wheat: "#fbe3b4", rice: "#e3f0d3", "pearl millet": "#efe8c8", sorghum: "#f9d9c8", mustard: "#fff0a8", cotton: "#e8e3f5", chickpea: "#f7e6c6",
  groundnut: "#f6dfc0", soybean: "#e2f1cb", sugarbeets: "#f6dde4", sugarcane: "#e6f2c4", carrots: "#ffdfc2", lettuce: "#daf2cc", apples: "#ffd9d9", oranges: "#ffe0b8", peaches: "#ffdccb",
  strawberries: "#ffd6da", blueberries: "#dbe2fb", raspberries: "#fbd6e4"};
const named = c => PLURAL[c] || c;
const icon = c => `<svg viewBox="0 0 64 64"><use href="/crops.svg#${(c === "maize" ? "corn" : c).replace(" ", "-")}"/></svg>`;
const RAMP = ["#73508a", "#a05583", "#c26a63", "#e79a45", "#f6c431", "#ffe894"];  // dim to bright on aubergine
const country = () => document.querySelector("[name=country]:checked").value;
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
const cap = s => s[0].toUpperCase() + s.slice(1);
const num = (v, d = 0) => v.toLocaleString("en-US", {minimumFractionDigits: d, maximumFractionDigits: d});
const amount = v => num(v, v < 200 ? 1 : 0);
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
let index, map, food, names, place, id, crop, tab = "food", ticket = 0, shapes = {};
let grams = null, nutrient = null;  // the nutrition tab: portion size and the ring that is open
let effect = 0, change = null;  // the weather slider: which month, and how far from normal

async function get(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "The server did not answer.");
  return r.json();
}
function fail(message) { $("error").textContent = message || ""; $("error").hidden = !message; }

/* ---------- map ---------- */
const label = i => `${map.places[i][0]}, ${index.states[map.places[i][1]].name}`;
function valueOf(i) {
  const v = map.places[i][3][map.crops.indexOf(crop)];
  if (country() !== "us") return v;
  const [low, high] = index.crops[crop].ph, ph = +$("ph").value, gap = Math.max(low - ph, ph - high, 0);
  return v * Math.exp(-((gap / 0.5) ** 2));  // the soil part of the match, as in web/app.py
}
function shade(v) {
  if (v === null || v === undefined) return "#442850";
  const t = country() === "us" ? v : (v - 0.4) / 1.4;  // India: 0.4x to 1.8x the average district
  return RAMP[Math.max(0, Math.min(RAMP.length - 1, Math.floor(t * RAMP.length)))];
}
function versus(v) {
  if (country() === "us") return `${Math.round(v * 100)}% match`;
  const d = Math.round((v - 1) * 100);
  return d === 0 ? "about average" : `${Math.abs(d)}% ${d > 0 ? "above" : "below"} average`;
}
function drawMap() {
  $("map").setAttribute("viewBox", `-12 -12 ${map.size[0] + 24} ${map.size[1] + 24}`);
  $("map").innerHTML = map.blank.map(d => `<path class="blank" d="${d}"/>`).join("") +
    Object.entries(map.places).map(([k, p]) => `<path data-id="${k}" d="${p[2]}"/>`).join("") + '<path id="ring"/>';
  shapes = {};
  $("map").querySelectorAll("[data-id]").forEach(p => shapes[p.dataset.id] = p);
}
function paintMap() {
  for (const k in shapes) shapes[k].style.fill = shade(valueOf(k));
  $("ring").setAttribute("d", map.places[id]?.[2] || "");
  $("scale-name").textContent = country() === "us" ? `${cap(named(crop))}: how well it matches` : `${cap(named(crop))}: yield against the average district`;
}
$("map").onpointermove = e => {
  const k = e.target.dataset?.id, tip = $("tip");
  if (!k || e.pointerType === "touch") { tip.hidden = true; return; }
  const v = valueOf(k), box = $("map").parentElement.getBoundingClientRect();
  tip.innerHTML = `<b>${esc(label(k))}</b><br>${cap(named(crop))}: ${v === null ? "not grown recently" : versus(v)}`;
  tip.hidden = false;
  const x = e.clientX - box.left, y = e.clientY - box.top;
  tip.style.left = Math.min(Math.max(8, x - tip.offsetWidth / 2), box.width - tip.offsetWidth - 8) + "px";
  tip.style.top = (y > 90 ? y - tip.offsetHeight - 14 : y + 20) + "px";
};
$("map").onpointerleave = () => $("tip").hidden = true;
$("map").onclick = e => { if (e.target.dataset?.id) choose(e.target.dataset.id); };

/* ---------- finding a place ---------- */
$("search").oninput = () => { const hit = names[$("search").value.trim().toLowerCase()]; if (hit) { choose(hit); $("search").value = ""; $("search").blur(); } };
$("find").onsubmit = e => {
  e.preventDefault();
  const text = $("search").value.trim().toLowerCase();
  if (!text) return;
  const hit = names[text] || Object.entries(names).find(([n]) => n.startsWith(text))?.[1];
  if (hit) { choose(hit); $("search").value = ""; } else fail(`No match for "${$("search").value}". Try another spelling, or tap the map.`);
};
$("locate").onclick = () => {
  if (!navigator.geolocation) return fail("This browser cannot share your location.");
  $("locate").textContent = "Finding you…";
  const done = () => $("locate").textContent = "Use my location";
  navigator.geolocation.getCurrentPosition(async p => {
    try {
      const near = await get(`/api/nearest?country=${country()}&lat=${p.coords.latitude.toFixed(2)}&lon=${p.coords.longitude.toFixed(2)}`);
      if (near.place) choose(near.place); else fail(`You seem to be outside ${country() === "us" ? "the United States" : "India"}. Tap a place on the map instead.`);
    } catch (e) { fail(e.message); }
    done();
  }, () => { fail("Location is blocked in your browser. Tap the map or search instead."); done(); }, {timeout: 10000});
};

/* ---------- the answer ---------- */
const query = () => new URLSearchParams({country: country(), state: map.places[id]?.[1] || "", place: id});
async function choose(next) { id = next; await loadPlace(); loadWeather(); }
async function loadPlace() {
  const mine = ++ticket, q = query();
  q.set("ph", $("ph").value);
  try {
    const data = await get("/api/place?" + q);
    if (mine !== ticket) return;  // a newer choice was made while this one loaded
    fail(); place = data;
    change = null; effect = 0;
    show();
  } catch (e) { if (mine === ticket) fail("Could not load this place. " + e.message); }
}
function show() { showAnswer(); paintMap(); showPanel(); }
function verdict(v) {
  if (v === null) return "Not grown here lately";
  const steps = country() === "us" ? [[0.75, "Yes, a great fit"], [0.5, "Yes, a good fit"], [0.3, "Maybe, a fair fit"], [0, "Not a natural fit"]]
    : [[1.25, "Yes, it thrives here"], [0.95, "Yes, it does well"], [0.7, "Yes, with lower yields"], [0, "It struggles here"]];
  return steps.find(([least]) => v >= least)[1];
}
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function seasonBar([from, to]) {
  const on = m => from <= to ? m >= from && m <= to : m >= from || m <= to, all = MONTHS.every((_, i) => on(i + 1));
  return `<span class="year" aria-hidden="true">${MONTHS.map((m, i) => `<i class="${on(i + 1) ? "on" : ""}">${m[0]}</i>`).join("")}</span><span class="${all ? "" : "sr"}">${all ? "All year" : `${MONTHS[from - 1]} to ${MONTHS[to - 1]}`}</span>`;
}
function topSpots() {  // the best place in each state, then the best three of those
  const best = {};
  for (const k in map.places) { const v = valueOf(k), s = map.places[k][1]; if (v !== null && !(best[s]?.[1] >= v)) best[s] = [k, v]; }
  return Object.values(best).sort((a, b) => b[1] - a[1]).slice(0, 3);
}
function showAnswer() {
  const us = country() === "us", best = place.crops[0], c = place.crops.find(c => c.crop === crop), s = index.crops[crop];
  $("what").textContent = named(crop);
  $("where").textContent = "in " + place.name;
  document.title = `${cap(named(crop))} in ${place.name} · Agri Forecast`;
  $("answer").style.setProperty("--tint", TINT[crop]);
  if ($("art").dataset.crop !== crop) { $("art").innerHTML = icon(crop); $("art").dataset.crop = crop; }
  $("place-name").textContent = label(id);
  $("headline").textContent = verdict(c.score);
  $("fit").textContent = c.score === null ? "This district has no recent harvest on record." : us ? `The climate and soil are a ${versus(c.score)}.` : `Yields are ${versus(c.score)}.`.replace("about average", "about average for India");
  $("better").hidden = best === c || best.score === null;
  if (!$("better").hidden) { $("better").innerHTML = `${icon(best.crop)}<span>Best here: <b>${cap(named(best.crop))}</b>, ${versus(best.score)}</span>`; $("better").dataset.crop = best.crop; }
  const [low, high] = s.ph, ph = +$("ph").value, target = ph < low ? low : high;
  $("fix").hidden = !us || (ph >= low && ph <= high);
  $("fix").innerHTML = `${cap(named(crop))} need${/s$/.test(named(crop)) ? "" : "s"} ${ph > high ? "more acidic" : "less acidic"} soil. <b>Try pH ${target.toFixed(1)}</b>`;
  $("fix").dataset.ph = target;
  $("yield-name").textContent = c.basis === "country" ? "National average" : c.basis === "state" ? `Average in ${index.states[map.places[id][1]].name}` : c.score === null ? `Average up to ${c.expected[2]}` : "Expected yield";
  $("yield").innerHTML = `<b>${amount(c.expected[0])}</b> ${s.unit}`;
  $("season").innerHTML = seasonBar(s.season);
  $("spots-name").textContent = us ? "Where it fits best" : "Where it yields most";
  $("spots").innerHTML = topSpots().map(([k]) => `<button type="button" data-id="${k}">${esc(map.places[k][0].replace(/ \/.*/, ""))}, ${esc(us ? map.places[k][1] : index.states[map.places[k][1]].name)}</button>`).join("");
  $("picker").querySelectorAll("button").forEach(b => {  // the small bar is how well each crop does here
    const v = place.crops.find(c => c.crop === b.dataset.crop).score, bar = b.querySelector("i");
    b.setAttribute("aria-pressed", b.dataset.crop === crop);
    b.title = v === null ? "Not grown here lately" : cap(versus(v));
    bar.style.width = `${v === null ? 0 : us ? v * 100 : Math.min(v / 2 * 100, 100)}%`; bar.style.background = shade(v);
  });
}
function pick(next) { crop = next; change = null; effect = 0; grams = null; nutrient = null; show(); }
function drawPicker() {
  $("picker").innerHTML = map.crops.map(c => `<button type="button" data-crop="${c}">${icon(c)}<span>${cap(named(c))}</span><span class="fill"><i></i></span></button>`).join("");
}
$("picker").onclick = e => { const b = e.target.closest("[data-crop]"); if (b && place) pick(b.dataset.crop); };
function centerPick() { const b = $("picker").querySelector(`[data-crop="${crop}"]`); $("picker").scrollLeft = b.offsetLeft - ($("picker").clientWidth - b.offsetWidth) / 2; }
$("better").onclick = () => { pick($("better").dataset.crop); centerPick(); };
$("fix").onclick = () => { $("ph").value = $("fix").dataset.ph; $("ph").oninput(); loadPlace(); };
$("spots").onclick = e => { const b = e.target.closest("[data-id]"); if (b) choose(b.dataset.id); };
$("ph").oninput = () => { $("ph-out").textContent = (+$("ph").value).toFixed(1); if (place) paintMap(); };
$("ph").onchange = loadPlace;

async function loadWeather() {
  const q = query().toString(), box = $("weather");
  box.textContent = "Loading weather…";
  let html;
  try {
    const w = await get("/api/weather?" + q);
    const day = d => new Date(d + "T12:00").toLocaleDateString("en-US", {weekday: "short"});
    const wet = w.days.filter(d => d.rain >= 1);
    const alerts = w.alerts?.length ? ` <b class="alert">${w.alerts.map(esc).join(", ")}</b>` : country() === "us" && w.alerts === null ? " Alerts could not be checked." : "";
    html = `<b>${Math.round(w.now.temp)}°C now.</b> ${wet.length ? `Rain ${wet.length === 7 ? "every day this week" : "on " + wet.map(d => day(d.date)).join(", ")}.` : "No rain expected this week."}${alerts}`;
  } catch (e) { html = esc(e.message); }
  if (q === query().toString()) box.innerHTML = html;
}

/* ---------- the tabs ---------- */
const HELPS = {Protein: "builds and repairs muscle", Fiber: "keeps digestion regular", Iron: "helps blood carry oxygen", Calcium: "builds bones and teeth", Magnesium: "helps muscles and nerves work",
  Potassium: "helps control blood pressure", Zinc: "supports the immune system and healing", "Vitamin A": "supports eyesight and the immune system", "Vitamin C": "helps wounds heal and the body absorb iron",
  "Vitamin K": "helps blood clot", Folate: "helps the body make new cells", "Vitamin B6": "helps the body use protein"};
const PANELS = {
  food(el) {
    const f = food[crop];
    if (!f) { el.innerHTML = `<p class="big-note">${cap(named(crop))} is grown for its fiber, not as food.</p>`; return; }
    if (grams === null) grams = f.grams;
    const top = Object.entries(f.percent).sort((a, b) => b[1] - a[1]).slice(0, 6).filter(([, v]) => v >= 1), size = v => v < 10 ? num(v, v % 1 ? 1 : 0) : num(Math.round(v));
    if (!top.some(([n]) => n === nutrient)) nutrient = top[0]?.[0];
    el.innerHTML = `<div class="food"><div>
      <p class="kcal"><b id="kcal"></b> calories</p>
      <label class="slide"><span id="portion"></span><input id="grams" type="range" min="${f.grams / 4}" max="${f.grams * 3}" step="${f.grams / 20}" value="${grams}"></label>
      <p class="sides"><span>Smaller</span><span>Bigger</span></p></div>
      <div>${top.length ? `<div class="rings">${top.map(([n]) => `<button type="button" data-n="${n}"><span class="ring"><svg viewBox="0 0 80 80"><circle cx="40" cy="40" r="34"/><circle class="arc" cx="40" cy="40" r="34" pathLength="100" transform="rotate(-90 40 40)"/></svg><b></b></span>${n}</button>`).join("")}</div>
      <p id="helps" class="helps" role="status"></p>` : '<p class="big-note">Sugar gives energy, but almost no vitamins, minerals, protein or fiber.</p>'}</div></div>
      <p class="fine">For ${f.food}. ${top.length ? "Rings show the share of an adult's daily need (FDA daily values). " : ""}Source: USDA FoodData Central.</p>`;
    const update = () => {
      const k = grams / 100, times = grams / f.grams;
      $("kcal").textContent = num(Math.round(f.kcal * k));
      $("portion").innerHTML = Math.abs(times - 1) < 0.02 ? `<b>${cap(f.serving)}</b>${/ g /.test(f.serving) ? "" : ` (${size(grams)} g)`}` : `<b>${size(grams)} g</b>${/ g /.test(f.serving) ? "" : ` (${f.serving} is ${size(f.grams)} g)`}`;
      el.querySelectorAll("[data-n]").forEach(b => {
        const v = f.percent[b.dataset.n] * k;
        b.querySelector("b").textContent = Math.round(v) + "%"; b.querySelector(".arc").style.strokeDasharray = `${Math.min(v, 100)} 100`;
        b.setAttribute("aria-pressed", b.dataset.n === nutrient);
      });
      if (top.length) $("helps").innerHTML = `<b>${nutrient}</b> ${HELPS[nutrient]}.`;
    };
    $("grams").oninput = () => { grams = +$("grams").value; update(); };
    el.querySelector(".rings")?.addEventListener("click", e => { const b = e.target.closest("[data-n]"); if (b) { nutrient = b.dataset.n; update(); } });
    update();
  },
  if(el, c, s) {
    if (!s.effects.length) { el.innerHTML = `<p class="big-note">No single month shows a clear effect on ${named(crop)}.</p>`; return; }
    const e = s.effects[effect], heat = e.variable === "temperature", month = e.month.replace(" (previous year)", "");
    if (change === null) change = heat ? Math.min(1, e.max) : Math.max(-1, e.min);
    el.innerHTML = `<div class="if"><div>
      <div class="chips" role="group" aria-label="Month">${s.effects.map((e, i) => `<button type="button" data-i="${i}" aria-pressed="${i === effect}">${e.month.replace(" (previous year)", "")} ${e.variable === "rain" ? "rain" : "heat"}</button>`).join("")}</div>
      <label class="slide"><span id="if-label"></span><input id="if-range" type="range" min="${e.min}" max="${e.max}" step="0.1" value="${change}"></label>
      <p class="sides"><span>${heat ? "Cooler" : "Drier"}</span><span>${heat ? "Warmer" : "Wetter"}</span></p></div>
      <div class="result"><p id="if-big" class="big"></p><p id="if-text"></p></div></div>
      <p class="fine">An average pattern across the country. ${s.r2 > 0.005 ? `Monthly weather explains only about ${Math.round(s.r2 * 100)}% of yearly swings in ${named(crop)}.` : `Monthly weather alone does not predict ${named(crop)} yield well.`}</p>`;
    const update = () => {
      const pct = e.effect * change, d = Math.abs(change);
      $("if-label").innerHTML = heat ? `${month} is <b>${d < 0.05 ? "normal" : `${d.toFixed(1)}°C ${change > 0 ? "warmer" : "cooler"}`}</b>` : `${month} has <b>${d < 0.05 ? "normal rain" : `${Math.round(d * 25.4)} mm ${change > 0 ? "more" : "less"} rain`}</b>`;
      $("if-big").textContent = `${pct > 0.05 ? "+" : pct < -0.05 ? "−" : ""}${Math.abs(pct).toFixed(1)}%`;
      $("if-big").className = "big " + (pct > 0.05 ? "up" : pct < -0.05 ? "down" : "");
      $("if-text").textContent = `About ${amount(c.expected[0] * (1 + pct / 100))} ${s.unit} instead of ${amount(c.expected[0])}`;
    };
    $("if-range").oninput = () => { change = +$("if-range").value; update(); };
    el.querySelector(".chips").onclick = ev => { const b = ev.target.closest("[data-i]"); if (!b) return; effect = +b.dataset.i; change = null; showPanel(); el.querySelector(`[data-i="${effect}"]`).focus(); };
    update();
  },
  past(el, c, s) {
    if (c.yields.length < 2) { el.innerHTML = `<p class="big-note">No yearly records of ${named(crop)} here since 1990.</p>`; return; }
    const mean = a => a.reduce((t, p) => t + p[1], 0) / a.length, long = c.yields.length >= 12;
    const pct = long ? Math.round((mean(c.yields.slice(-5)) / mean(c.yields.slice(0, 5)) - 1) * 100) : 0;
    const where = {place: place.name, state: index.states[map.places[id][1]].name, country: "the country"}[c.basis];
    el.innerHTML = `<p class="big-note">${long ? `${cap(named(crop))} yield in ${esc(where)} is <b class="${pct >= 0 ? "up" : "down"}">${pct >= 0 ? "up" : "down"} ${Math.abs(pct)}%</b> since the early ${c.yields[0][0]}s.`.replace(/early (\d{3})\ds/, (m, d) => `${c.yields[0][0] % 10 < 4 ? "early" : "late"} ${d}0s`) : `${cap(named(crop))} yield in ${esc(where)}`}</p><div id="line"></div><p class="fine">${s.unit}, ${c.yields[0][0]} to ${c.yields.at(-1)[0]}. Move along the line to see each year.</p>`;
    lineChart($("line"), c.yields);
  },
  trust(el, c, s) {
    const a = s.accuracy;
    if (!a) { el.innerHTML = `<p class="big-note">There are too few ${named(crop)} records to test. Treat this as a rough guide.</p>`; return; }
    const rows = [["5-year average", a.overall.average, "used on this page"], ["Long-term trend", a.overall.trend, ""], ["Trend + weather", a.overall.weather, ""]];
    const worst = Math.max(...rows.map(r => r[1]));
    el.innerHTML = `<p class="big-note">Our yield estimate is usually off by about <b>${Math.round(a.overall.average)}%</b>.</p>
      <div class="bars">${rows.map(([n, v, note], i) => `<div class="${i ? "" : "on"}"><span>${n}${note ? ` <small>${note}</small>` : ""}</span><span class="track"><i style="width:${v / worst * 100}%"></i></span><b>${v}%</b></div>`).join("")}</div>
      <p class="fine">Average miss across ${num(a.n)} past yields, each estimated using only earlier years. Shorter is better.</p>`;
  }
};
function showPanel() { PANELS[tab]($("panel"), place.crops.find(c => c.crop === crop), index.crops[crop]); }
const tabs = [...document.querySelectorAll("[role=tab]")];
function openTab(t) {
  tab = t.id.slice(4);
  tabs.forEach(o => { o.setAttribute("aria-selected", o === t); o.tabIndex = o === t ? 0 : -1; });
  $("panel").setAttribute("aria-labelledby", t.id);
  if (place) showPanel();
}
tabs.forEach((t, i) => { t.onclick = () => openTab(t);
  t.onkeydown = e => { const step = {ArrowRight: 1, ArrowLeft: -1}[e.key]; if (step) { const n = tabs[(i + step + tabs.length) % tabs.length]; openTab(n); n.focus(); } }; });

function lineChart(el, points) {
  const W = 1000, H = 260, L = 60, R = 16, T = 14, B = 28, first = points[0][0], span = points.at(-1)[0] - first;
  const top = Math.max(...points.map(p => p[1])), mag = 10 ** Math.floor(Math.log10(top / 3)), step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(k => k * 3 >= top);
  const max = step * Math.ceil(top / step), x = y => L + (y - first) / span * (W - L - R), y = v => T + (1 - v / max) * (H - T - B);
  let svg = "", d = "", last = null;
  for (let v = 0; v <= max + step / 2; v += step) svg += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#ebe4ef"/><text x="${L - 10}" y="${y(v) + 5}" text-anchor="end">${num(v, step % 1 ? 1 : 0)}</text>`;
  for (let t = Math.ceil(first / 5) * 5; t <= first + span; t += 5) svg += `<text x="${x(t)}" y="${H - 4}" text-anchor="middle">${t}</text>`;
  for (const [yr, v] of points) { d += `${last !== null && yr - last <= 1 ? "L" : "M"}${x(yr).toFixed(1)} ${y(v).toFixed(1)}`; last = yr; }
  el.innerHTML = `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Yield from ${first} to ${first + span}">${svg}<path class="${calm ? "" : "draw"}" pathLength="1" d="${d}" fill="none" stroke="#7a3b9e" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/><circle r="7" fill="#f6c431" stroke="#34163f" stroke-width="3" visibility="hidden"/></svg><div class="tip" hidden></div></div>`;
  const box = el.firstChild, dot = box.querySelector("circle"), tip = box.querySelector(".tip");
  box.onpointermove = e => {
    const b = box.getBoundingClientRect(), at = first + ((e.clientX - b.left) / b.width * W - L) / (W - L - R) * span;
    const p = points.reduce((a, c) => Math.abs(c[0] - at) < Math.abs(a[0] - at) ? c : a), k = b.width / W;
    dot.setAttribute("cx", x(p[0])); dot.setAttribute("cy", y(p[1])); dot.setAttribute("visibility", "visible");
    tip.innerHTML = `<b>${p[0]}</b> ${amount(p[1])}`; tip.hidden = false;
    tip.style.left = Math.min(Math.max(0, x(p[0]) * k - tip.offsetWidth / 2), b.width - tip.offsetWidth) + "px";
    tip.style.top = (y(p[1]) * k > 60 ? y(p[1]) * k - 48 : y(p[1]) * k + 16) + "px";
  };
  box.onpointerleave = () => { tip.hidden = true; dot.setAttribute("visibility", "hidden"); };
}

/* ---------- start ---------- */
async function loadCountry() {
  const c = country();
  try {
    const [i, m, n] = await Promise.all([get("/api/country/" + c), get("/api/map/" + c), food || get("/api/nutrition")]);
    if (c !== country()) return;
    index = i; map = m; food = n; grams = null; nutrient = null;
    crop = [crop, TWIN[crop], START[c][2]].find(k => k in index.crops);  // keep the chosen crop if this country grows it
    const word = c === "india" ? "district" : "county";
    $("search").placeholder = `Find your ${word}`; $("search").setAttribute("aria-label", `Find your ${word}`);
    $("soil").hidden = c !== "us";
    names = {};
    for (const k in map.places) names[label(k).toLowerCase()] = k;
    $("places").innerHTML = Object.keys(map.places).map(k => `<option value="${esc(label(k))}">`).join("");
    drawMap(); drawPicker(); centerPick();
    choose(Object.keys(map.places).find(k => map.places[k][1] === START[c][0] && map.places[k][0] === START[c][1]));
  } catch (e) { fail("Could not load the data. " + e.message); }
}
document.querySelectorAll("[name=country]").forEach(r => r.onchange = loadCountry);
loadCountry();
