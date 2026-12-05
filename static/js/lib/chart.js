/*
  The 14-day bar chart on the owner's overview. It is drawn as plain SVG on the
  dark "ledger" board. One measure is shown at a time (sales, orders or margin),
  so there is a single axis. Hover or touch a day to read its numbers, or switch
  to the table to read every day at once.
*/

import { html, raw, esc, $, mount, onClick, remount } from "./dom.js";
import { icon } from "./icons.js";
import { money, moneyShort, number, dayLabel, plural } from "./format.js";

const HEIGHT = 236;
const PAD = { top: 30, right: 8, bottom: 30, left: 50 };
const STEPS = [1, 2, 4, 6, 8, 10];
const charts = new WeakMap();

const longDay = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short" });

function niceCeil(value) {
  if (!(value > 0)) return 0;
  const power = Math.pow(10, Math.floor(Math.log10(value)));
  for (const step of STEPS) {
    if (step * power >= value) return step * power;
  }
  return 10 * power;
}

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

/** A bar with a square foot on the baseline and a softly rounded top. */
function barPath(x, y, w, h, radius) {
  const r = Math.min(radius, h, w / 2);
  return (
    "M" + x.toFixed(1) + "," + (y + h).toFixed(1) +
    "V" + (y + r).toFixed(1) +
    "Q" + x.toFixed(1) + "," + y.toFixed(1) + " " + (x + r).toFixed(1) + "," + y.toFixed(1) +
    "H" + (x + w - r).toFixed(1) +
    "Q" + (x + w).toFixed(1) + "," + y.toFixed(1) + " " + (x + w).toFixed(1) + "," + (y + r).toFixed(1) +
    "V" + (y + h).toFixed(1) + "Z"
  );
}

/**
 * createChart(host, { title, note, days, series })
 *   days   [{ date: "2026-12-02", ...numbers }]  oldest first, the last one is today
 *   series [{ key, label, kind: "money" | "count", unit?: "order" }]
 * Returns { destroy() }.
 */
export function createChart(host, options) {
  const { title, note = "", days, series } = options;
  const chart = { current: series[0].key, table: false, width: 0, hot: -1, bars: [], tops: [], band: 0 };
  charts.set(host, chart);
  host.setAttribute("data-chart", "");

  const seriesOf = () => series.find((item) => item.key === chart.current) || series[0];
  const valueOf = (day, item) => Number(day[item.key]) || 0;
  const full = (day, item) => {
    const value = valueOf(day, item);
    return item.kind === "money" ? money(value) : number(value) + " " + plural(value, item.unit || "item");
  };
  const short = (value, item) => (item.kind === "money" ? moneyShort(value) : number(value));

  function frame() {
    const item = seriesOf();
    remount(host, html`
      <div class="chart-head">
        <div class="chart-title">${title}${note ? html`<small>${note}</small>` : ""}</div>
        <div class="cluster">
          <div class="seg seg-sm" role="group" aria-label="What the chart shows">
            ${series.map(
              (entry) => html`<button type="button" data-click="con-chart-series" data-id="${entry.key}" aria-pressed="${String(entry.key === item.key)}">${entry.label}</button>`
            )}
          </div>
          <button class="btn btn-ghost btn-sm" type="button" data-click="con-chart-table" aria-pressed="${String(chart.table)}">${icon("list")} ${chart.table ? "Chart" : "Table"}</button>
        </div>
      </div>
      <div class="chart-body" data-chart-body></div>`);
    draw();
  }

  function tableHtml() {
    return html`
      <div class="table-wrap">
        <table class="table">
          <caption class="vh">${title}, day by day</caption>
          <thead><tr><th scope="col">Day</th>${series.map((entry) => html`<th class="num" scope="col">${entry.label}</th>`)}</tr></thead>
          <tbody>
            ${days
              .map((day, index) => ({ day, index }))
              .reverse()
              .map(
                ({ day, index }) => html`
                  <tr>
                    <td>${index === days.length - 1 ? "Today" : dayLabel(day.date)}</td>
                    ${series.map((entry) => html`<td class="num">${full(day, entry)}</td>`)}
                  </tr>`
              )}
          </tbody>
        </table>
      </div>`;
  }

  function svgMarkup(width) {
    const item = seriesOf();
    const count = days.length;
    const plotW = width - PAD.left - PAD.right;
    const plotH = HEIGHT - PAD.top - PAD.bottom;
    const band = plotW / count;
    const barW = Math.min(34, band * 0.68);
    const values = days.map((day) => valueOf(day, item));
    const peak = Math.max(0, ...values);
    const max = peak <= 0 ? (item.kind === "money" ? 100000 : 4) : item.kind === "money" ? niceCeil(peak / 100) * 100 : niceCeil(peak);
    const base = PAD.top + plotH;
    const yOf = (value) => PAD.top + plotH * (1 - value / max);

    chart.band = band;
    chart.width = width;
    chart.tops = [];

    let out = "";
    for (const level of [max, max / 2]) {
      const y = yOf(level);
      out += '<line class="ch-grid" x1="' + PAD.left + '" x2="' + (width - PAD.right) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '"/>';
      out += '<text class="ch-label" x="' + (PAD.left - 8) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end">' + esc(short(level, item)) + "</text>";
    }
    out += '<line class="ch-base" x1="' + PAD.left + '" x2="' + (width - PAD.right) + '" y1="' + base + '" y2="' + base + '"/>';
    out += '<text class="ch-label" x="' + (PAD.left - 8) + '" y="' + (base + 4) + '" text-anchor="end">0</text>';

    let peakIndex = -1;
    values.forEach((value, index) => {
      if (value > 0 && (peakIndex === -1 || value > values[peakIndex])) peakIndex = index;
    });

    values.forEach((value, index) => {
      const x = PAD.left + index * band + (band - barW) / 2;
      if (value <= 0) {
        chart.tops.push(base);
        out += '<rect class="ch-bar is-zero" x="' + x.toFixed(1) + '" y="' + (base - 2) + '" width="' + barW.toFixed(1) + '" height="2" rx="1"/>';
        return;
      }
      const h = Math.max(4, (plotH * value) / max);
      chart.tops.push(base - h);
      out += '<path class="ch-bar" d="' + barPath(x, base - h, barW, h, 4) + '"/>';
    });

    // Only the highest day and today carry a number; hover gives the rest.
    const labelled = new Set();
    if (peakIndex >= 0) labelled.add(peakIndex);
    const last = count - 1;
    if (values[last] > 0 && (peakIndex < 0 || Math.abs(peakIndex - last) * band >= 52)) labelled.add(last);
    for (const index of labelled) {
      const centre = clamp(PAD.left + (index + 0.5) * band, PAD.left + 16, width - PAD.right - 16);
      out += '<text class="ch-label strong" x="' + centre.toFixed(1) + '" y="' + (chart.tops[index] - 7).toFixed(1) + '" text-anchor="middle">' + esc(short(values[index], item)) + "</text>";
    }

    const step = width < 460 ? 3 : 2;
    days.forEach((day, index) => {
      if ((last - index) % step !== 0) return;
      const centre = PAD.left + (index + 0.5) * band;
      out += '<text class="ch-label' + (index === last ? " strong" : "") + '" x="' + centre.toFixed(1) + '" y="' + (HEIGHT - 8) + '" text-anchor="middle">' + esc(index === last ? "Today" : dayLabel(day.date)) + "</text>";
    });

    const summary =
      item.label + " for the last " + count + " days." +
      (peakIndex >= 0 ? " Highest: " + full(days[peakIndex], item) + " on " + dayLabel(days[peakIndex].date) + "." : " Nothing yet.") +
      " Today: " + full(days[last], item) + ".";

    return (
      '<svg viewBox="0 0 ' + width + " " + HEIGHT + '" width="' + width + '" height="' + HEIGHT + '" role="img" aria-label="' + esc(summary) + '">' +
      out +
      "</svg>"
    );
  }

  function draw() {
    const body = $("[data-chart-body]", host);
    if (!body) return;
    chart.hot = -1;
    if (chart.table) {
      mount(body, tableHtml());
      return;
    }
    const width = Math.max(300, Math.floor(body.clientWidth || host.clientWidth || 600));
    mount(body, raw(svgMarkup(width) + '<div class="ch-tip" data-tip hidden></div>'));
    chart.bars = Array.from(body.querySelectorAll(".ch-bar"));
    wire(body);
  }

  function hide() {
    const tip = $("[data-tip]", host);
    if (tip) tip.hidden = true;
    if (chart.bars[chart.hot]) chart.bars[chart.hot].classList.remove("is-hot");
    chart.hot = -1;
  }

  function show(index) {
    const tip = $("[data-tip]", host);
    if (!tip || !chart.bars[index]) return;
    hide();
    chart.hot = index;
    chart.bars[index].classList.add("is-hot");
    const item = seriesOf();
    const day = days[index];
    const others = series.filter((entry) => entry.key !== item.key).map((entry) => full(day, entry));
    mount(tip, html`
      <span>${index === days.length - 1 ? "Today" : longDay.format(new Date(day.date + "T12:00:00"))}</span>
      <strong>${full(day, item)}</strong>
      ${others.length ? html`<span>${others.join(" · ")}</span>` : ""}`);
    tip.hidden = false;

    const centre = PAD.left + (index + 0.5) * chart.band;
    const top = chart.tops[index];
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    let left;
    let y;
    if (top - h - 12 >= 0) {
      left = clamp(centre - w / 2, 0, chart.width - w);
      y = top - h - 12;
    } else {
      // A tall bar leaves no room above it, so the note goes beside it.
      y = 2;
      left = clamp(centre > chart.width / 2 ? centre - 26 - w : centre + 26, 0, chart.width - w);
    }
    tip.style.left = left + "px";
    tip.style.top = y + "px";
  }

  function wire(body) {
    const svg = $("svg", body);
    if (!svg) return;
    const pick = (event) => {
      const box = svg.getBoundingClientRect();
      if (!box.width) return;
      const x = ((event.clientX - box.left) * chart.width) / box.width;
      const index = Math.floor((x - PAD.left) / chart.band);
      if (index < 0 || index >= days.length) hide();
      else if (index !== chart.hot) show(index);
    };
    svg.addEventListener("pointermove", pick);
    svg.addEventListener("pointerdown", pick);
    svg.addEventListener("pointerleave", (event) => {
      if (event.pointerType !== "touch") hide();
    });
  }

  // A tap anywhere else puts the note away (touch screens have no "leave").
  const outside = (event) => {
    if (!host.contains(event.target) || !event.target.closest("svg")) hide();
  };
  document.addEventListener("pointerdown", outside);

  // Draw again when the width changes, so the writing stays a readable size.
  let observer = null;
  if (typeof ResizeObserver === "function") {
    observer = new ResizeObserver(() => {
      const body = $("[data-chart-body]", host);
      if (!body || chart.table) return;
      const width = Math.floor(body.clientWidth);
      if (width && Math.abs(width - chart.width) > 6) draw();
    });
    observer.observe(host);
  }

  chart.redraw = frame;
  frame();

  return {
    destroy() {
      document.removeEventListener("pointerdown", outside);
      if (observer) observer.disconnect();
      charts.delete(host);
    },
  };
}

onClick("con-chart-series", (button) => {
  const host = button.closest("[data-chart]");
  const chart = host && charts.get(host);
  if (!chart) return;
  chart.current = button.dataset.id;
  chart.redraw();
});

onClick("con-chart-table", (button) => {
  const host = button.closest("[data-chart]");
  const chart = host && charts.get(host);
  if (!chart) return;
  chart.table = !chart.table;
  chart.redraw();
});
