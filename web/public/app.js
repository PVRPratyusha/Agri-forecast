const $ = id => document.getElementById(id);
const START = {india: ["Punjab", "Ludhiana"], us: ["IA", "Story County"]};
const RAMP = ["#73508a", "#a05583", "#c26a63", "#e79a45", "#f6c431", "#ffe894"];  // dim to bright on aubergine
const country = () => document.querySelector("[name=country]:checked").value;
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
const cap = s => s[0].toUpperCase() + s.slice(1);
const num = (v, d = 0) => v.toLocaleString("en-US", {minimumFractionDigits: d, maximumFractionDigits: d});
const amount = v => num(v, v < 200 ? 1 : 0);
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
let index, map, names, place, id, crop, picked = false, all = false, tab = "if", ticket = 0, shapes = {};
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
  $("scale-name").textContent = country() === "us" ? `${cap(crop)}: how well it matches` : `${cap(crop)}: yield against the average district`;
}
$("map").onpointermove = e => {
  const k = e.target.dataset?.id, tip = $("tip");
  if (!k || e.pointerType === "touch") { tip.hidden = true; return; }
  const v = valueOf(k), box = $("map").parentElement.getBoundingClientRect();
  tip.innerHTML = `<b>${esc(label(k))}</b><br>${cap(crop)}: ${v === null ? "not grown recently" : versus(v)}`;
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
    if (!picked) crop = place.crops[0].crop;
    change = null; effect = 0;
    show();
  } catch (e) { if (mine === ticket) fail("Could not load this place. " + e.message); }
}
function show() { showAnswer(); paintMap(); showPanel(); }
function showAnswer() {
  const us = country() === "us", best = place.crops[0], c = place.crops.find(c => c.crop === crop);
  $("where").textContent = "in " + place.name;
  $("place-name").textContent = label(id);
  if (us && c === best && c.score < 0.3) $("headline").textContent = "None of these crops is a strong match";
  else if (c === best && c.score !== null) $("headline").innerHTML = `${us ? "Best match" : "Strongest crop"}: <b>${cap(crop)}</b>, ${us ? Math.round(c.score * 100) + "%" : versus(c.score)}`;
  else $("headline").innerHTML = c.score === null ? `<b>${cap(crop)}</b> is not grown here recently` : `<b>${cap(crop)}</b>: ${versus(c.score)}`;
  const known = place.crops.filter(c => c.score !== null), shown = all ? place.crops : (known.length ? known : place.crops).slice(0, 3);
  if (!shown.includes(c)) shown.push(c);
  $("cards").innerHTML = shown.map(c => {
    const s = index.crops[c.crop], w = c.score === null ? 0 : us ? c.score * 100 : Math.min(c.score / 2 * 100, 100);
    return `<button type="button" class="card" data-crop="${c.crop}" aria-pressed="${c.crop === crop}">
      <span class="name">${cap(c.crop)}</span><span class="yield">${amount(c.expected[0])} <small>${s.unit}</small></span>
      <span class="fill"><i style="width:${w}%;background:${shade(c.score)}"></i></span>
      <span class="sub">${c.score === null ? "Not grown here recently" : versus(c.score)}${s.group ? ` · ${s.group.split(" ")[0].toLowerCase()} crop` : ""}</span></button>`;
  }).join("");
  $("more").textContent = all ? "Show fewer crops" : `Show all ${place.crops.length} crops`;
  $("more").setAttribute("aria-expanded", all);
}
$("cards").onclick = e => { const b = e.target.closest("[data-crop]"); if (!b) return;
  crop = b.dataset.crop; picked = true; change = null; effect = 0; show(); $("cards").querySelector(`[data-crop="${crop}"]`).focus(); };
$("more").onclick = () => { all = !all; showAnswer(); };
$("ph").oninput = () => { $("ph-out").textContent = (+$("ph").value).toFixed(1); if (place) paintMap(); };
$("ph").onchange = loadPlace;

async function loadWeather() {
  const q = query().toString(), box = $("weather");
  box.innerHTML = '<p class="sub">Loading weather…</p>';
  let html;
  try {
    const w = await get("/api/weather?" + q), wettest = Math.max(10, ...w.days.map(d => d.rain));
    const day = d => new Date(d + "T12:00").toLocaleDateString("en-US", {weekday: "short"});
    const wet = w.days.filter(d => d.rain >= 1);
    const alerts = w.alerts?.length ? ` <b class="alert">${w.alerts.map(esc).join(", ")}</b>` : country() === "us" && w.alerts === null ? " Alerts could not be checked." : "";
    html = `<p><b>${Math.round(w.now.temp)}°C now.</b> ${wet.length ? `Rain on ${wet.length === 7 ? "every day this week" : wet.map(d => day(d.date)).join(", ")}.` : "No rain expected this week."}${alerts}</p><ol>` +
      w.days.map(d => `<li><span class="drop" title="${num(d.rain, 1)} mm rain"><i style="height:${d.rain >= 0.1 ? Math.max(d.rain / wettest * 100, 6) : 0}%"></i></span><b>${Math.round(d.high)}°</b><span>${day(d.date)}</span><span class="sr">${num(d.rain, 1)} mm rain</span></li>`).join("") + "</ol>";
  } catch (e) { html = `<p class="sub">${esc(e.message)}</p>`; }
  if (q === query().toString()) box.innerHTML = html;
}

/* ---------- the three tabs ---------- */
const PANELS = {
  if(el, c, s) {
    if (!s.effects.length) { el.innerHTML = `<p class="big-note">No single month shows a clear effect on ${crop}.</p>`; return; }
    const e = s.effects[effect], heat = e.variable === "temperature", month = e.month.replace(" (previous year)", "");
    if (change === null) change = heat ? Math.min(1, e.max) : Math.max(-1, e.min);
    el.innerHTML = `<div class="if"><div>
      <div class="chips" role="group" aria-label="Month">${s.effects.map((e, i) => `<button type="button" data-i="${i}" aria-pressed="${i === effect}">${e.month.replace(" (previous year)", "")} ${e.variable === "rain" ? "rain" : "heat"}</button>`).join("")}</div>
      <label class="slide"><span id="if-label"></span><input id="if-range" type="range" min="${e.min}" max="${e.max}" step="0.1" value="${change}"></label>
      <p class="sides"><span>${heat ? "Cooler" : "Drier"}</span><span>${heat ? "Warmer" : "Wetter"}</span></p></div>
      <div class="result"><p id="if-big" class="big"></p><p id="if-text"></p></div></div>
      <p class="fine">An average pattern across the country. ${s.r2 > 0.005 ? `Monthly weather explains only about ${Math.round(s.r2 * 100)}% of yearly swings in ${crop}.` : `Monthly weather alone does not predict ${crop} yield well.`}</p>`;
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
    if (c.yields.length < 2) { el.innerHTML = `<p class="big-note">No yearly records of ${crop} here since 1990.</p>`; return; }
    const mean = a => a.reduce((t, p) => t + p[1], 0) / a.length, long = c.yields.length >= 12;
    const pct = long ? Math.round((mean(c.yields.slice(-5)) / mean(c.yields.slice(0, 5)) - 1) * 100) : 0;
    const where = {place: place.name, state: index.states[map.places[id][1]].name, country: "the country"}[c.basis];
    el.innerHTML = `<p class="big-note">${long ? `${cap(crop)} yield in ${esc(where)} is <b class="${pct >= 0 ? "up" : "down"}">${pct >= 0 ? "up" : "down"} ${Math.abs(pct)}%</b> since the early ${c.yields[0][0]}s.`.replace(/early (\d{3})\ds/, (m, d) => `${c.yields[0][0] % 10 < 4 ? "early" : "late"} ${d}0s`) : `${cap(crop)} yield in ${esc(where)}`}</p><div id="line"></div><p class="fine">${s.unit}, ${c.yields[0][0]} to ${c.yields.at(-1)[0]}. Move along the line to see each year.</p>`;
    lineChart($("line"), c.yields);
  },
  trust(el, c, s) {
    const a = s.accuracy;
    if (!a) { el.innerHTML = `<p class="big-note">There are too few ${crop} records to test. Treat this as a rough guide.</p>`; return; }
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
    const [i, m] = await Promise.all([get("/api/country/" + c), get("/api/map/" + c)]);
    if (c !== country()) return;
    index = i; map = m; picked = false; all = false;
    const word = c === "india" ? "district" : "county";
    $("search").placeholder = `Find your ${word}`; $("search").setAttribute("aria-label", `Find your ${word}`);
    $("soil").hidden = c !== "us";
    names = {};
    for (const k in map.places) names[label(k).toLowerCase()] = k;
    $("places").innerHTML = Object.keys(map.places).map(k => `<option value="${esc(label(k))}">`).join("");
    drawMap();
    choose(Object.keys(map.places).find(k => map.places[k][1] === START[c][0] && map.places[k][0] === START[c][1]));
  } catch (e) { fail("Could not load the data. " + e.message); }
}
document.querySelectorAll("[name=country]").forEach(r => r.onchange = loadCountry);
loadCountry();
