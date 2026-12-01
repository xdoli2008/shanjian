const configs = new WeakMap();
const watched = new Set();
const observer = new ResizeObserver((entries) => {
  for (const { target } of entries) {
    if (target.isConnected) draw(target);
  }
});
const format = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });

export const number = (value) => value == null ? '—' : format.format(value);
export const glucose = (value) => value == null ? '—' : value.toFixed(Math.round(value * 10) === value * 10 ? 1 : 2);
export const clock = (at) => at == null ? '时间未记' : new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(at);

export function renderChart(container, config) {
  if (!container) return;
  for (const node of watched) {
    if (node.isConnected) continue;
    observer.unobserve(node);
    watched.delete(node);
  }
  configs.set(container, config);
  watched.add(container);
  observer.observe(container);
  draw(container);
}

function shape(name, attributes, parent, label) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (label != null) node.textContent = label;
  parent.append(node);
  return node;
}

function draw(container) {
  const { points, samples = [], bands = [], markers = [], start, end, axis, label, wide = false,
    gap = Infinity, timeAxis = false } = configs.get(container);
  const observed = [...points, ...samples].filter((sample) => sample?.[1] != null).sort((a, b) => a[0] - b[0]);
  container.replaceChildren();
  if (!observed.length) {
    const text = document.createElement('p');
    text.className = 'empty';
    text.textContent = '这段时间暂无可绘制的血糖读数。';
    container.append(text);
    return;
  }
  const width = Math.max(container.clientWidth - 26, 230);
  const height = wide ? (width > 510 ? 224 : 202) : 174;
  const left = 34;
  const right = width - 13;
  const top = 12;
  const bottom = height - 25;
  const values = observed.map((sample) => sample[1]);
  const low = Math.max(0, Math.floor(Math.min(...values) - 0.3));
  const paddedHigh = Math.max(low + 3, Math.ceil(Math.max(...values) + 0.3));
  const interval = Math.ceil((paddedHigh - low) / 5);
  const high = low + interval * Math.ceil((paddedHigh - low) / interval);
  const x = (value) => left + ((value - start) / (end - start)) * (right - left);
  const y = (value) => bottom - ((value - low) / (high - low)) * (bottom - top);
  const svg = shape('svg', {
    class: wide ? 'chart wide' : 'chart', viewBox: `0 0 ${width} ${height}`, role: 'img',
    'aria-label': label, tabindex: 0, preserveAspectRatio: 'none',
  }, container);
  for (const band of bands) {
    const from = x(Math.max(start, band.start));
    const to = x(Math.min(end, band.end));
    if (from >= to) continue;
    const rectangle = shape('rect', { x: from, y: top, width: to - from, height: bottom - top, class: 'exercise' }, svg);
    shape('title', {}, rectangle, `${band.name} ${clock(band.start)}–${clock(band.end)}`);
  }
  for (let level = low; level <= high; level += interval) {
    shape('line', { x1: left, x2: right, y1: y(level), y2: y(level), class: 'grid' }, svg);
    shape('text', { x: left - 8, y: y(level) + 4, class: 'axis', 'text-anchor': 'end' }, svg, level.toFixed(1));
  }
  const count = width > 465 ? 6 : 4;
  const ticks = [start];
  if (timeAxis) {
    const hour = 3600000;
    const spacing = [1, 2, 3, 4, 6, 8, 12].find((step) => step * hour * count >= end - start) * hour;
    const midnight = Math.floor((start + 8 * hour) / (24 * hour)) * 24 * hour - 8 * hour;
    for (let at = midnight + Math.ceil((start - midnight) / spacing) * spacing; at < end; at += spacing) {
      if (at - start > spacing * .45 && end - at > spacing * .45) ticks.push(at);
    }
  } else {
    for (let step = 1; step < count; step += 1) ticks.push(start + (step * (end - start)) / count);
  }
  ticks.push(end);
  for (const at of ticks) {
    shape('text', {
      x: x(at), y: height - 5, class: 'axis', 'text-anchor': at === end ? 'end' : at === start ? 'start' : 'middle',
    }, svg, axis(at));
  }
  for (const marker of markers) {
    if (marker.at < start || marker.at > end) continue;
    const line = shape('line', { x1: x(marker.at), x2: x(marker.at), y1: top, y2: bottom, class: 'next' }, svg);
    shape('title', {}, line, `${marker.label} ${clock(marker.at)}`);
  }

  if (points.length) {
    let previous = null;
    let path = '';
    for (const sample of points) {
      if (sample[1] == null) {
        previous = null;
        continue;
      }
      path += `${previous != null && sample[0] - previous <= gap ? 'L' : 'M'}${x(sample[0]).toFixed(1)} ${y(sample[1]).toFixed(1)} `;
      previous = sample[0];
    }
    shape('path', { d: path, class: 'signal' }, svg);
  }
  const dots = observed.length <= 35 ? observed : samples;
  for (const [at, value, meta] of dots) {
    if (value == null) continue;
    const dot = shape('circle', {
      cx: x(at), cy: y(value), r: meta?.peak ? 4.8 : 3.8, class: `point ${meta?.crossed ? 'cross' : meta?.peak ? 'peak' : ''}`,
    }, svg);
    shape('title', {}, dot, `${meta?.label ?? axis(at)}  ${glucose(value)} mmol/L`);
  }

  const cursor = shape('line', { x1: 0, x2: 0, y1: top, y2: bottom, class: 'cursor', visibility: 'hidden' }, svg);
  const pointerDot = shape('circle', { r: 4.2, class: 'point', visibility: 'hidden' }, svg);
  const readout = document.createElement('div');
  readout.className = 'chart-reading';
  readout.setAttribute('aria-live', 'polite');
  container.append(readout);
  const hint = '指向曲线查看读数，或聚焦图表后使用方向键。';
  readout.textContent = hint;
  let active = -1;
  const inspect = (index) => {
    active = index;
    if (index < 0) {
      cursor.setAttribute('visibility', 'hidden');
      pointerDot.setAttribute('visibility', 'hidden');
      readout.textContent = hint;
      return;
    }
    const [at, value, meta] = observed[index];
    const description = meta?.label ? ` · ${meta.label}` : '';
    readout.textContent = `${meta?.timeLabel ?? axis(at)}${description} · ${glucose(value)} mmol/L${meta?.crossed ? ' · 跨餐' : ''}`;
    const position = x(at);
    cursor.setAttribute('x1', position);
    cursor.setAttribute('x2', position);
    pointerDot.setAttribute('cx', position);
    pointerDot.setAttribute('cy', y(value));
    cursor.setAttribute('visibility', 'visible');
    pointerDot.setAttribute('visibility', 'visible');
  };
  svg.addEventListener('pointermove', (event) => {
    const box = svg.getBoundingClientRect();
    if (!box.width) return;
    const xInGraph = (event.clientX - box.left) * width / box.width;
    const target = start + ((xInGraph - left) / (right - left)) * (end - start);
    let nearest = 0;
    for (let index = 1; index < observed.length; index += 1) {
      if (Math.abs(observed[index][0] - target) < Math.abs(observed[nearest][0] - target)) nearest = index;
    }
    if (nearest !== active) inspect(nearest);
  });
  svg.addEventListener('pointerleave', () => inspect(-1));
  svg.addEventListener('blur', () => inspect(-1));
  svg.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const direction = event.key === 'ArrowLeft' ? -1 : 1;
    inspect(Math.max(0, Math.min(observed.length - 1, active + direction)));
  });
}
