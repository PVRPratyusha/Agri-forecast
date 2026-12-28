const $ = id => document.getElementById(id);
const METHODS = [["Trend + weather", "#7a3b9e"], ["Trend only", "#c98500"], ["5-year average", "#0e8f86"]];
const DEFAULTS = {india: ["Punjab", "Ludhiana"], us: ["IA", "Story County"]};
const country = () => document.querySelector("[name=country]:checked").value;
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
const cap = s => s[0].toUpperCase() + s.slice(1);
const num = (v, d = 0) => v.toLocaleString("en-US", {minimumFractionDigits: d, maximumFractionDigits: d});
const amount = v => num(v, v < 200 ? 1 : 0);
const span = c => c[1] === c[2] ? c[1] : `${c[1]}–${c[2]}`;
const RANKING = {
  us: "Match compares the last 10 seasons here with the seasons when each crop yielded well across the country, and with the soil pH it prefers. Select a crop for details.",
  india: "Ranked by this district's own yield compared with the average Indian district growing the crop, in the latest 5 years of district data (to 2017). Select a crop for details."};
const signed = v => (v > 0 ? "+" : "−") + Math.abs(v).toFixed(1);
let index, place, crop, picked = false, ticket = 0;  // picked: the visitor chose the crop

async function get(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "The server did not answer.");
  return r.json();
}
function fail(message) { $("error").textContent = message || ""; $("error").hidden = !message; }

/* Line chart. series: [{name, color, points: [[year, value]]}]; a crosshair shows every value for a year. */
function lineChart(el, series, format) {
  const W = 480, H = 220, L = 48, R = 8, T = 10, B = 24;
  const years = [...new Set(series.flatMap(s => s.points.map(p => p[0])))].sort((a, b) => a - b);
  const top = Math.max(...series.flatMap(s => s.points.map(p => p[1])));
  const mag = 10 ** Math.floor(Math.log10(top / 4)), step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(k => k * 4 >= top);
  const max = step * Math.ceil(top / step), first = years[0], span = Math.max(years.at(-1) - first, 1);
  const x = y => L + (y - first) / span * (W - L - R), y = v => T + (1 - v / max) * (H - T - B);
  let svg = "";
  for (let v = 0; v <= max + step / 2; v += step)
    svg += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#ebe4ef"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${format(v)}</text>`;
  const every = [1, 2, 5, 10, 20].find(k => span / k <= 7) || 50;
  for (let t = Math.ceil(first / every) * every; t <= first + span; t += every)
    svg += `<text x="${x(t)}" y="${H - 4}" text-anchor="middle">${t}</text>`;
  for (const s of series) {
    let d = "", last = null;
    for (const [yr, v] of s.points) { d += `${last !== null && yr - last <= 1 ? "L" : "M"}${x(yr).toFixed(1)} ${y(v).toFixed(1)}`; last = yr; }
    svg += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    s.points.forEach(([yr, v], i) => {  // a year with no neighbours has no line, so mark it
      if (s.points[i - 1]?.[0] !== yr - 1 && s.points[i + 1]?.[0] !== yr + 1) svg += `<circle cx="${x(yr)}" cy="${y(v)}" r="3" fill="${s.color}"/>`;
    });
  }
  const legend = series.length > 1 ? `<div class="legend">${series.map(s => `<span><i style="background:${s.color}"></i>${s.name}</span>`).join("")}</div>` : "";
  el.innerHTML = `${legend}<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Line chart, ${first} to ${first + span}">${svg}<line class="hair" y1="${T}" y2="${H - B}" stroke="#8f8296" visibility="hidden"/></svg><div class="tip" hidden></div></div>`;
  const box = el.querySelector(".chart"), hair = el.querySelector(".hair"), tip = el.querySelector(".tip");
  box.onpointermove = e => {
    const b = box.getBoundingClientRect(), at = first + ((e.clientX - b.left) / b.width * W - L) / (W - L - R) * span;
    const yr = years.reduce((a, c) => Math.abs(c - at) < Math.abs(a - at) ? c : a), px = x(yr) / W * b.width;
    hair.setAttribute("x1", x(yr)); hair.setAttribute("x2", x(yr)); hair.setAttribute("visibility", "visible");
    tip.innerHTML = `<b>${yr}</b>` + series.map(s => { const p = s.points.find(p => p[0] === yr);
      return p ? `<br>${s.name ? s.name + ": " : ""}${format(p[1])}` : ""; }).join("");
    tip.hidden = false;
    tip.style.left = Math.max(0, px > b.width / 2 ? px - tip.offsetWidth - 10 : px + 10) + "px";
  };
  box.onpointerleave = () => { tip.hidden = true; hair.setAttribute("visibility", "hidden"); };
}

function rank(c) {
  if (country() === "us") return `<span class="meter"><i style="width:${c.score * 100}%"></i></span>${Math.round(c.score * 100)}%`;
  if (c.score === null) return '<span class="none">Not grown here recently</span>';
  const d = Math.round((c.score - 1) * 100);
  const width = Math.min(Math.abs(d), 100) / 2;  // the middle of the bar is the average district
  return `<span class="versus"><i class="${d < 0 ? "below" : "above"}" style="width:${width}%"></i></span>` +
    (d === 0 ? "Same as average" : `${Math.abs(d)}% ${d > 0 ? "above" : "below"} average`);
}

function showCrops() {
  $("ranking").textContent = RANKING[country()];
  $("crops").innerHTML = `<div class="scroll"><table><thead><tr><th>Crop</th>${country() === "india" ? "<th>Season</th>" : ""}<th>${country() === "us" ? "Match" : "Yield here"}</th><th>Recent yield</th><th>Yield is from</th></tr></thead><tbody>` +
    place.crops.map(c => { const s = index.crops[c.crop];
      const from = {place: "this " + $("place-label").textContent.toLowerCase(), state: "state average", country: "country average"}[c.basis];
      return `<tr class="${c.crop === crop ? "on" : ""}"><td><button type="button" data-crop="${c.crop}" aria-pressed="${c.crop === crop}">${cap(c.crop)}</button></td>${s.group ? `<td>${s.group}</td>` : ""}
      <td>${rank(c)}</td>
      <td>${amount(c.expected[0])} ${s.unit}</td><td>${from}, ${span(c.expected)}</td></tr>`; }).join("") + "</tbody></table></div>";
}

function showDetail() {
  const c = place.crops.find(c => c.crop === crop), s = index.crops[crop];
  document.querySelector(".crop-name").textContent = cap(crop);
  const where = {place: place.name, state: index.states[$("state").value].name, country: "the country"}[c.basis];
  $("expected").textContent = `Expect about ${amount(c.expected[0])} ${s.unit}, the ${span(c.expected)} average for ${where}.`;
  $("soil").textContent = `Prefers soil pH ${s.ph[0]} to ${s.ph[1]} (general guide value).`;
  $("t-yield").textContent = `Yield by year in ${where}, ${s.unit}`;
  if (c.yields.length) lineChart($("c-yield"), [{name: "", color: "#7a3b9e", points: c.yields}], v => num(v, v % 1 && v < 200 ? 1 : 0));
  else $("c-yield").innerHTML = `<p class="note">No yearly records of ${crop} here since 1990.</p>`;
  if (s.national.length) lineChart($("c-national"), [{name: "", color: "#7a3b9e", points: s.national}], v => num(v));
  else $("c-national").innerHTML = `<p class="note">FAOSTAT does not list ${crop} separately.</p>`;
  $("n-national").textContent = s.national.length ? "Whole-country yield from FAOSTAT. It can use a different product weight than the local figure, such as cotton with seed." : "";
  $("effects").innerHTML = s.effects.length ? "<ul>" + s.effects.map(e => `<li>${e.variable === "rain" ? `1 inch (25 mm) more rain in ${e.month}` : `${e.month} 1°C warmer than normal`}: <b>${signed(e.effect)}%</b> yield (95% range ${signed(e.low)} to ${signed(e.high)})</li>`).join("") +
    `</ul><p class="note">Measured on ${num(s.rows)} yearly records from ${num(s.places)} places, ${s.years[0]}–${s.years[1]}. ${s.r2 > 0.005 ? `Monthly weather explains about ${Math.round(s.r2 * 100)}% of the yearly swings.` : "Together, these months do not predict the yield of years the model has not seen."}</p>`
    : `<p class="note">No month shows a clear effect on ${crop} in these records.</p>`;
  const a = s.accuracy;
  if (!a) { $("accuracy").innerHTML = `<p class="note">There are too few ${crop} records to measure accuracy.</p>`; return; }
  const o = a.overall, best = Math.min(o.weather, o.trend, o.average);
  const verdict = o.weather < o.trend && o.weather < o.average ? "Adding weather gave the smallest miss." : o.average === best ? "The simple 5-year average did as well as or better than the others." : "Following the trend gave the smallest miss.";
  $("accuracy").innerHTML = `<p>Average miss: <b>${o.weather}%</b> with trend and weather, <b>${o.trend}%</b> with trend only, <b>${o.average}%</b> with the 5-year average. ${verdict}</p><div></div>
    <p class="note">Miss as % of the average yield, over ${num(a.n)} estimates that each use only earlier years. The weather line also uses that season's actual weather.</p>`;
  lineChart($("accuracy").querySelector("div"), METHODS.map(([name, color], i) => ({name, color, points: a.by_year.map(r => [r[0], r[i + 1]])})), v => num(v, v % 1 ? 1 : 0) + "%");
}

const query = () => new URLSearchParams({country: country(), state: $("state").value, place: $("place").value});

async function loadPlace() {
  const mine = ++ticket, q = query();
  const ph = parseFloat($("ph").value);
  if (!(ph >= 3 && ph <= 10)) return fail("Enter a soil pH between 3 and 10.");
  q.set("ph", ph); q.set("irrigated", $("irrigated").checked ? 1 : 0);
  try {
    const data = await get("/api/place?" + q);
    if (mine !== ticket) return;  // a newer choice was made while this one loaded
    fail(); place = data;
    if (!picked) crop = place.crops[0].crop;
    $("place-name").textContent = place.name;
    showCrops(); showDetail();
  } catch (e) { if (mine === ticket) fail("Could not load this place. " + e.message); }
}

async function loadWeather() {
  const q = query().toString(), box = $("weather");
  box.innerHTML = '<p class="note">Loading…</p>';
  let html;
  try {
    const w = await get("/api/weather?" + q);
    const day = d => new Date(d + "T12:00").toLocaleDateString("en-US", {weekday: "short", day: "numeric", month: "short"});
    const alerts = country() !== "us" ? "" : w.alerts === null ? " Weather alerts could not be checked." : w.alerts.length ? ` <b>Active alerts: ${w.alerts.map(esc).join(", ")}.</b>` : " No active weather alerts.";
    html = `<p class="now"><strong>${Math.round(w.now.temp)}°C</strong> now, ${w.now.humidity}% humidity.${alerts}</p><div class="days">` +
      w.days.map(d => `<div><span>${day(d.date)}</span><b>${Math.round(d.high)}°</b> / ${Math.round(d.low)}°C<span class="${d.rain >= 0.5 ? "wet" : ""}">${num(d.rain, d.rain % 1 ? 1 : 0)} mm rain</span></div>`).join("") + "</div>";
  } catch (e) { html = `<p class="note">${esc(e.message)} Try again in a few minutes.</p>`; }
  if (q === query().toString()) box.innerHTML = html;
}

function fillPlaces(preferred) {
  const places = index.states[$("state").value].places;
  $("place").innerHTML = places.map(([id, name]) => `<option value="${id}">${esc(name)}</option>`).join("");
  const hit = places.find(p => p[1] === preferred);
  if (hit) $("place").value = hit[0];
  loadPlace(); loadWeather();
}

async function loadCountry() {
  const c = country();
  try {
    const data = await get("/api/country/" + c);
    if (c !== country()) return;
    index = data; picked = false;
    document.querySelectorAll(".us-only").forEach(e => e.hidden = c !== "us");
    $("place-label").textContent = c === "india" ? "District" : "County";
    $("state").innerHTML = Object.entries(index.states).sort((a, b) => a[1].name.localeCompare(b[1].name))
      .map(([code, s]) => `<option value="${code}">${esc(s.name)}</option>`).join("");
    $("state").value = DEFAULTS[c][0];
    fillPlaces(DEFAULTS[c][1]);
  } catch (e) { fail("Could not load the data. " + e.message); }
}

document.querySelectorAll("[name=country]").forEach(r => r.onchange = loadCountry);
$("state").onchange = () => fillPlaces();
$("place").onchange = () => { loadPlace(); loadWeather(); };
$("ph").onchange = $("irrigated").onchange = loadPlace;
$("crops").onclick = e => { const b = e.target.closest("[data-crop]"); if (!b) return; crop = b.dataset.crop; picked = true; showCrops(); showDetail();
  $("crops").querySelector(`[data-crop="${crop}"]`).focus(); $("h-detail").scrollIntoView({behavior: "smooth"}); };
loadCountry();
