const $ = id => document.getElementById(id);
const START = {india: ["Punjab", "Ludhiana", "rice"], us: ["IA", "Story County", "corn"]};
const TWIN = {corn: "maize", maize: "corn"};  // the same crop under each country's name
const PLURAL = {sugarbeets: "sugar beets", soybean: "soybeans", groundnut: "groundnuts", chickpea: "chickpeas"};
const named = c => PLURAL[c] || c;
const icon = c => `<svg viewBox="0 0 64 64"><use href="/crops.svg#${(c === "maize" ? "corn" : c).replace(" ", "-")}"/></svg>`;
const RAMP = ["#53489e", "#8b52ae", "#c45a9c", "#ee727a", "#fca35c", "#ffe383"];  // dim to bright on navy
const country = () => document.querySelector("[name=country]:checked").value;
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
const cap = s => s[0].toUpperCase() + s.slice(1);
const num = (v, d = 0) => v.toLocaleString("en-US", {minimumFractionDigits: d, maximumFractionDigits: d});
const amount = v => num(v, v < 200 ? 1 : 0);
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
let index, map, food, names, place, id, crop, tab = "food", ticket = 0, shapes = {};
let grams = null, nutrient = null;  // the nutrition tab: portion size and the ring that is open
let effect = 0, change = null;  // the weather slider: which month (-1 is the whole season), and how far from normal
let warmer = 0, wetter = 0;  // whole season: °C and % away from normal
let span = 1, rival = "";  // the yield comparison: how many years, and a state the visitor adds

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
  if (v === null || v === undefined) return "#1b3358";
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
  const text = $("locate").querySelector("span"), done = () => text.textContent = "Use my location";
  text.textContent = "Finding you…";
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
    change = null; effect = 0; warmer = wetter = 0;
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
  $("yield-name").textContent = c.basis === "country" ? "National average" : c.basis === "state" ? `Average in ${index.states[map.places[id][1]].name}` : c.score === null ? `Average up to ${c.expected[2]}` : "5-year average";
  $("yield").innerHTML = `<b>${amount(c.expected[0])}</b> ${s.unit}`;
  $("season").innerHTML = seasonBar(s.season);
  const f = c.forecast;
  $("next").hidden = !f;
  if (f) { $("next-name").textContent = `${f.year} prediction`; $("next-yield").innerHTML = `<b>${amount(f.yield)}</b> ${s.unit} <span>(likely ${num(Math.round(f.low))} to ${num(Math.round(f.high))})</span><small>From ${f.year} weather, by a machine learning model. In tests it missed by ${Math.round(f.mape)}% on average.</small>`; showReasons(f, s.unit); }
  $("spots-name").textContent = us ? "Where it fits best" : "Where it yields most";
  $("spots").innerHTML = topSpots().map(([k]) => `<button type="button" data-id="${k}">${esc(map.places[k][0].replace(/ \/.*/, ""))}, ${esc(us ? map.places[k][1] : index.states[map.places[k][1]].name)}</button>`).join("");
  $("picker").querySelectorAll("button").forEach(b => {  // the small bar is how well each crop does here
    const v = place.crops.find(c => c.crop === b.dataset.crop).score, bar = b.querySelector("i");
    b.setAttribute("aria-pressed", b.dataset.crop === crop);
    b.title = v === null ? "Not grown here lately" : cap(versus(v));
    bar.style.width = `${v === null ? 0 : us ? v * 100 : Math.min(v / 2 * 100, 100)}%`; bar.style.background = shade(v);
  });
}
function showReasons(f, unit) {  // SHAP values: how much each month's weather moved the prediction
  const month = m => m.replace(" (previous year)", ""), rest = f.effect - f.reasons.reduce((t, r) => t + r.effect, 0), most = Math.max(...f.reasons.map(r => Math.abs(r.effect)), Math.abs(rest), 1);
  const signed = v => `${v > 0.05 ? "+" : v < -0.05 ? "−" : ""}${Math.abs(v).toFixed(1)}%`;
  const text = r => { const heat = r.variable === "temperature", d = Math.abs(r.difference); return d < (heat ? 0.1 : 1) ? `${month(r.month)} ${heat ? "temperature" : "rain"} near normal` : heat ? `${month(r.month)} ${d.toFixed(1)}°C ${r.difference > 0 ? "warmer" : "cooler"}` : `${month(r.month)} ${Math.round(d)} mm ${r.difference > 0 ? "wetter" : "drier"}`; };
  const row = (name, v) => `<li><span>${name}</span><span class="push"><i class="${v < 0 ? "less" : "more"}" style="width:${Math.abs(v) / most * 50}%"></i></span><b>${signed(v)}</b></li>`;
  $("reasons").innerHTML = `<p>The long-term trend gives ${amount(f.trend)} ${unit}. The season's weather, compared with normal, changes that by <b>${signed(f.effect)}</b>:</p><ul>${f.reasons.map(r => row(text(r), r.effect)).join("")}${row("Everything else", rest)}</ul>`;
}
$("why").onclick = () => { const open = $("reasons").hidden; $("reasons").hidden = !open; $("why").setAttribute("aria-expanded", open); };
function pick(next) { crop = next; change = null; effect = 0; warmer = wetter = 0; grams = null; nutrient = null; show(); }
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
const monthChips = s => s.effects.length ? `<div class="chips" role="group" aria-label="When">${[[-1, "Whole season"], ...s.effects.map((e, i) => [i, `${e.month.replace(" (previous year)", "")} ${e.variable === "rain" ? "rain" : "heat"}`])]
  .map(([i, text]) => `<button type="button" data-i="${i}" aria-pressed="${i === effect}">${text}</button>`).join("")}</div>` : "";
const onMonth = el => { const box = el.querySelector(".chips"); if (box) box.onclick = ev => { const b = ev.target.closest("[data-i]"); if (!b) return; effect = +b.dataset.i; change = null; showPanel(); el.querySelector(`[data-i="${effect}"]`).focus(); }; };
function climateFit(temp, rain, cold, s) {  // the same formula as score() in web/app.py
  const g = s.climate, [low, high] = s.ph, ph = +$("ph").value, gap = country() === "us" ? Math.max(low - ph, ph - high, 0) : 0;
  let z = ((temp - g.temp_mean) / g.temp_std) ** 2 + ((rain - g.rain_mean) / g.rain_std) ** 2;
  if (cold < g.cold_mean) z += ((cold - g.cold_mean) / g.cold_std) ** 2;
  return Math.exp(-0.5 * z) * Math.exp(-((gap / 0.5) ** 2));
}
function wholeSeason(el, c, s) {
  const [temp, rain, cold] = c.climate, g = s.climate, start = climateFit(temp, rain, cold, s), pct = v => `${Math.round(v * 100)}%`;
  const scale = (mid, sd, values) => { const from = Math.max(0, Math.min(mid - 2 * sd, ...values)), to = Math.max(mid + 2 * sd, ...values); return v => Math.max(0, Math.min(100, (v - from) / (to - from) * 100)); };
  const at = {t: scale(g.temp_mean, g.temp_std, [temp - 10, temp + 10]), r: scale(g.rain_mean, g.rain_std, [rain * 0.5, rain * 2])};
  const band = (f, mid, sd) => `left:${f(mid - sd)}%;width:${f(mid + sd) - f(mid - sd)}%`;
  const slider = (key, icon, min, max, step, value, f, mid, sd) => `<div><label class="slide"><span><svg class="ico" aria-hidden="true"><use href="/icons.svg#${icon}"/></svg><span id="${key}-label" style="display:inline"></span></span><input id="${key}" type="range" min="${min}" max="${max}" step="${step}" value="${value}"></label>
    <div class="gauge" aria-hidden="true"><i class="ok" style="${band(f, mid, sd)}"></i><i class="me" id="${key}-me"></i></div><p class="gauge-note" id="${key}-note"></p></div>`;
  el.innerHTML = `${monthChips(s)}<div class="if"><div class="two">${slider("warm", "thermo", -10, 10, 0.5, warmer, at.t, g.temp_mean, g.temp_std)}${slider("wet", "drop", -50, 100, 5, wetter, at.r, g.rain_mean, g.rain_std)}</div>
    <div class="result"><p id="if-big" class="big"></p><p id="if-text"></p></div></div>
    <p class="fine"><i class="key"></i>The green zone is the usual weather where ${named(crop)} grow${/s$/.test(named(crop)) ? "" : "s"} well. The dot is ${esc(place.name)}.${country() === "india" ? " In India, irrigation often matters more than this match, so treat it as a rough guide." : ""}</p>`;
  const update = () => {
    const t = temp + warmer, r = rain * (1 + wetter / 100), now = climateFit(t, r, cold + warmer, s);
    $("warm-label").innerHTML = warmer ? `Season is <b>${Math.abs(warmer)}°C ${warmer > 0 ? "warmer" : "cooler"}</b>` : "Season has <b>normal warmth</b>";
    $("wet-label").innerHTML = wetter ? `Season has <b>${Math.abs(wetter)}% ${wetter > 0 ? "more" : "less"} rain</b>` : "Season has <b>normal rain</b>";
    $("warm-me").style.left = at.t(t) + "%"; $("wet-me").style.left = at.r(r) + "%";
    const off = (v, mid, sd, unit, less, more) => v < mid - sd ? `${num(mid - sd - v, unit === "°C" ? 1 : 0)}${unit} too ${less}` : v > mid + sd ? `${num(v - mid - sd, unit === "°C" ? 1 : 0)}${unit} too ${more}` : "in the green zone";
    $("warm-note").innerHTML = `${num(t, 1)}°C on average: <b>${off(t, g.temp_mean, g.temp_std, "°C", "cool", "warm")}</b>`;
    $("wet-note").innerHTML = `${num(r)} mm a month: <b>${off(r, g.rain_mean, g.rain_std, " mm", "dry", "wet")}</b>`;
    $("if-big").textContent = pct(now); $("if-big").className = "big " + (now > start + 0.005 ? "up" : now < start - 0.005 ? "down" : "");
    $("if-text").textContent = warmer || wetter ? `match for ${named(crop)}, compared with ${pct(start)} in normal weather` : `match for ${named(crop)} in normal weather. Move the sliders to change it.`;
  };
  $("warm").oninput = () => { warmer = +$("warm").value; update(); };
  $("wet").oninput = () => { wetter = +$("wet").value; update(); };
  onMonth(el); update();
}
const during = (series, end, years) => (series || []).filter(p => p[0] > end - years && p[0] <= end);
const mean = (series, end, years) => { const v = during(series, end, years).map(p => p[1]); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const KG_PER_HA = {"tons / acre": 2241.7, "cwt / acre": 112.085, "lb / acre": 1.12085, "kg / ha": 1};  // one unit of yield, in kg per hectare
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
    if (!s.effects.length) effect = -1;
    if (effect < 0) return wholeSeason(el, c, s);
    const e = s.effects[effect], heat = e.variable === "temperature", month = e.month.replace(" (previous year)", "");
    if (change === null) change = heat ? Math.min(1, e.max) : Math.max(-1, e.min);
    el.innerHTML = `<div class="if"><div>
      ${monthChips(s)}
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
    onMonth(el);
    update();
  },
  past(el, c, s) {
    const us = country() === "us", code = map.places[id][1], state = index.states[code].name, nation = us ? "United States" : "India", latest = s.average.at(-1)[0];
    const fresh = series => series?.length && series.at(-1)[0] >= latest - 4 ? series : null;
    const own = c.basis === "place" ? fresh(c.yields) : null, home = fresh(s.states[code]), base = own || home || s.average, end = base.at(-1)[0];
    const kind = s.by_place ? (us ? "average county" : "average district") : "", others = Object.keys(s.states).filter(k => index.states[k] && k !== code && mean(s.states[k], end, span) !== null);
    const top = others.concat(home ? code : []).sort((a, b) => mean(s.states[b], end, span) - mean(s.states[a], end, span))[0];
    if (!others.includes(rival)) rival = "";
    const rows = [[place.name, own, "this place"], [state, home, kind], [nation, s.average, kind || "average state"]];
    if (top && top !== code && top !== rival) rows.push([index.states[top].name, s.states[top], "highest state"]);
    if (rival) rows.push([index.states[rival].name, s.states[rival], rival === top ? "highest state" : "your pick"]);
    const shown = rows.map(([n, series, note]) => [n, mean(series, end, span), note]).filter(r => r[1] !== null), most = Math.max(...shown.map(r => r[1]));
    const who = own ? place.name : home ? state : nation, now = mean(base, end, span), before = mean(base, end - span, span), count = during(base, end, span).length;
    // Averages over many places move when the set of reporting places changes, so only a single series gets a "change"
    const d = before && (own || (home && !s.by_place)) && count === span && during(base, end - span, span).length === span ? Math.round((now / before - 1) * 100) : null;
    const when = span === 1 ? `in ${end}` : `a year, ${end - 4} to ${end}${count < 5 ? ` (${count} of 5 years reported)` : ""}`;
    el.innerHTML = `<div class="pickers"><div class="chips" role="group" aria-label="Years to compare"><button type="button" data-span="1" aria-pressed="${span === 1}">${us ? "Last" : "Latest"} year (${end})</button><button type="button" data-span="5" aria-pressed="${span === 5}">Last 5 years</button></div>
      <label>Compare with <select id="rival"><option value="">choose a state</option>${others.sort().map(k => `<option value="${k}"${k === rival ? " selected" : ""}>${esc(index.states[k].name)}</option>`).join("")}</select></label></div>
      <p class="big-note" id="versus">${esc(who)}: <b>${amount(now)} ${s.unit}</b> ${when}${d === null ? "" : `, <b class="${d >= 0 ? "up" : "down"}">${d === 0 ? "about the same" : `${d > 0 ? "up" : "down"} ${Math.abs(d)}%`}</b> ${d === 0 ? "as" : "on"} the ${span === 1 ? "year" : "5 years"} before`}.</p>
      ${own ? "" : `<p class="fine" style="margin:0 0 18px">${s.by_place ? `No recent ${named(crop)} records for ${esc(place.name)}` : `Yields for ${named(crop)} are reported by state, not county`}${home ? "" : `, and ${esc(state)} has none`}.</p>`}
      <div class="bars yields">${shown.map(([n, v, note], i) => `<div class="${i ? "" : "on"}"><span>${esc(n)}${note ? ` <small>${note}</small>` : ""}</span><span class="track"><i style="width:${v / most * 100}%"></i></span><b>${amount(v)} <small>${s.unit}</small></b></div>`).join("")}</div>
      <p class="sofar" id="line-name"></p><div id="line"></div><p class="fine" id="line-note"></p>`;
    el.querySelector(".chips").onclick = e => { const b = e.target.closest("[data-span]"); if (!b) return; span = +b.dataset.span; showPanel(); el.querySelector(`[data-span="${span}"]`).focus(); };
    $("rival").onchange = () => { rival = $("rival").value; showPanel(); $("rival").focus(); };
    let line = c.yields.length > 1 ? c.yields : [], unit = s.unit, name = c.basis === "place" ? place.name : `${state}${kind ? `, ${kind}` : ""}`, note = "";
    if (line.length < 2) {  // no local history: the country's own record, in this crop's unit where one exists
      const kg = crop === "corn" ? 62.77 : crop === "wheat" && us ? 67.25 : KG_PER_HA[s.unit];
      line = s.national.filter(p => p[0] >= 1990).map(([y, v]) => [y, v / (kg || 1)]); unit = kg ? s.unit : "kg / ha"; name = nation;
      note = ` National yield from FAOSTAT.${crop === "rice" ? " It counts rice before milling, so it is higher than the figures above." : ""}`;
    }
    if (line.length < 2) { line = s.average; unit = s.unit; name = `${nation}, ${kind || "average state"}`; note = ""; }
    if (!us) note += " District records in this database end in 2017 or 2018.";
    $("line-name").innerHTML = `<b>${esc(name)}</b> over the years <small>(shaded: the years compared above)</small>`;
    $("line-note").textContent = `${unit}, ${line[0][0]} to ${line.at(-1)[0]}. Move along the line to see each year.${note}`;
    lineChart($("line"), line, [end - span + 1, end]);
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

function lineChart(el, points, [from, to]) {
  const W = Math.max(320, Math.min(1000, el.clientWidth)), H = W < 600 ? 220 : 260, L = 60, R = 16, T = 14, B = 28, first = points[0][0], span = points.at(-1)[0] - first;
  const top = Math.max(...points.map(p => p[1])), mag = 10 ** Math.floor(Math.log10(top / 3)), step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(k => k * 3 >= top);
  const max = step * Math.ceil(top / step), x = y => L + (y - first) / span * (W - L - R), y = v => T + (1 - v / max) * (H - T - B);
  let svg = "", d = "", last = null;
  const left = Math.max(L, x(from - 0.5)), right = Math.min(W, x(to + 0.5));  // the years being compared
  if (right > left) svg += `<rect x="${left}" y="${T}" width="${right - left}" height="${H - T - B}" fill="#fff0c2"/>`;
  for (let v = 0; v <= max + step / 2; v += step) svg += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#dfe8f3"/><text x="${L - 10}" y="${y(v) + 5}" text-anchor="end">${num(v, step % 1 ? 1 : 0)}</text>`;
  for (let t = Math.ceil(first / 5) * 5; t <= first + span; t += 5) svg += `<text x="${x(t)}" y="${H - 4}" text-anchor="middle">${t}</text>`;
  const has = new Set(points.map(p => p[0]));
  for (const [yr, v] of points) if (!has.has(yr - 1) && !has.has(yr + 1)) svg += `<circle cx="${x(yr)}" cy="${y(v)}" r="4" fill="#1d5fc2"/>`;  // a year with no neighbors has no line
  for (const [yr, v] of points) { d += `${last !== null && yr - last <= 1 ? "L" : "M"}${x(yr).toFixed(1)} ${y(v).toFixed(1)}`; last = yr; }
  el.innerHTML = `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Yield from ${first} to ${first + span}">${svg}<path class="${calm ? "" : "draw"}" pathLength="1" d="${d}" fill="none" stroke="#1d5fc2" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/><circle r="7" fill="#ffc83d" stroke="#0a1f44" stroke-width="3" visibility="hidden"/></svg><div class="tip" hidden></div></div>`;
  const box = el.firstChild, dot = box.querySelector("circle[visibility]"), tip = box.querySelector(".tip");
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
