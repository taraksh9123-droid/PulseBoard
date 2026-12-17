const $ = (id) => document.getElementById(id);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const chartHistory = { cpu: [], gpu: [], memory: [], disk: [] };
const chartWindowMs = 60000;
let refreshInFlight = false;
let autoRefresh = true;
let pollTimer = null;
let monitorOnline = false;
const refreshIntervalMs = 1000;
const retryIntervalMs = 5000;
const monitorStorageKey = 'pulseboard-monitor-address';
const queryMonitor = new URLSearchParams(window.location.search).get('monitor');

function normalizeMonitorAddress(address) {
  if (!address) return '';
  try {
    const url = new URL(address.trim());
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    url.pathname = '';
    url.search = '';
    url.hash = '';
    return url.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

function getMonitorAddress() {
  const fromQuery = normalizeMonitorAddress(queryMonitor);
  if (fromQuery) return fromQuery;
  const saved = normalizeMonitorAddress(localStorage.getItem(monitorStorageKey));
  if (saved) return saved;
  if (window.location.protocol === 'http:' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    return window.location.origin;
  }
  return 'http://127.0.0.1:8765';
}

function monitorEndpoint() {
  return `${getMonitorAddress()}/api/metrics`;
}

function saveMonitorAddress(address) {
  const normalized = normalizeMonitorAddress(address);
  if (!normalized) return false;
  localStorage.setItem(monitorStorageKey, normalized);
  return true;
}

function setText(id, value) { $(id).textContent = value; }
function setSensorStatus(id, available) {
  const status = $(id);
  status.textContent = available ? 'Sensor online' : 'Sensor unavailable';
  status.classList.toggle('is-online', available);
}
function metric(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? clamp(number, 0, 100) : null;
}
function formatBytes(bytes) { return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`; }
function formatRate(bytes) { const mb = bytes / 1024 / 1024; return mb < 1 ? `${Math.round(bytes / 1024)} KB/s` : `${mb.toFixed(1)} MB/s`; }

function updateHistoryChart(type, value, options) {
  const history = chartHistory[type];
  const now = Date.now();
  history.push({ at: now, value: metric(value) });
  while (history.length && now - history[0].at > chartWindowMs) history.shift();

  let linePath = '';
  let areaPath = '';
  let segment = [];
  const pointAt = (sample) => ({
    x: options.left + (clamp((sample.at - (now - chartWindowMs)) / chartWindowMs, 0, 1) * options.width),
    y: options.bottom - (sample.value / 100) * options.height
  });
  const finishSegment = () => {
    if (!segment.length) return;
    linePath += segment.map((point, index) => `${index ? ' L' : ' M'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join('');
    areaPath += ` M${segment[0].x.toFixed(1)} ${options.areaBottom} L${segment.map((point) => `${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' L')} L${segment[segment.length - 1].x.toFixed(1)} ${options.areaBottom} Z`;
    segment = [];
  };
  history.forEach((sample) => {
    if (sample.value === null) { finishSegment(); return; }
    segment.push(pointAt(sample));
  });
  finishSegment();
  const dot = $(`${type}-chart-dot`);
  const latest = history[history.length - 1];
  if (!latest || latest.value === null) {
    dot.setAttribute('visibility', 'hidden');
  } else {
    const point = pointAt(latest);
    dot.setAttribute('cx', point.x.toFixed(1));
    dot.setAttribute('cy', point.y.toFixed(1));
    dot.setAttribute('visibility', 'visible');
  }
  const line = $(`${type}-chart-line`);
  line.setAttribute('d', linePath);
  $(`${type}-chart-glow`).setAttribute('d', linePath);
  $(`${type}-chart-area`).setAttribute('d', areaPath);
  if (options.emptyClass) line.closest('svg').classList.toggle(options.emptyClass, !history.some((sample) => sample.value !== null));
}

function updateUtilizationChart(type, value) {
  updateHistoryChart(type, value, { left: 26, width: 290, bottom: 66, height: 56, areaBottom: 70, emptyClass: 'is-empty' });
}

function updateMiniChart(type, value) {
  updateHistoryChart(type, value, { left: 2, width: 296, bottom: 40, height: 34, areaBottom: 44 });
}

function updateProcessList(processes = []) {
  const list = $('process-list');
  if (!processes.length) { list.innerHTML = '<div class="process-row placeholder">No process data available.</div>'; return; }
  const rows = processes.map((process, index) => {
    const row = document.createElement('div');
    row.className = 'process-row';
    const rank = document.createElement('span');
    rank.className = 'proc-index';
    rank.textContent = String(index + 1).padStart(2, '0');
    const name = document.createElement('span');
    name.className = 'proc-name';
    name.textContent = process.name || 'Unknown process';
    const bar = document.createElement('span');
    bar.className = 'proc-bar';
    const fill = document.createElement('span');
    fill.style.width = `${metric(process.cpu) || 0}%`;
    bar.append(fill);
    const usage = document.createElement('span');
    usage.className = 'proc-use';
    usage.textContent = `${(Number(process.cpu) || 0).toFixed(1)}%`;
    row.append(rank, name, bar, usage);
    return row;
  });
  list.replaceChildren(...rows);
}

function updateHardwareList(parts = []) {
  const list = $('hardware-list');
  if (!parts.length) { list.innerHTML = '<div class="hardware-row placeholder"><span class="empty-mark">+</span><span><strong>No hardware details available</strong><small>Windows did not return component information.</small></span></div>'; return; }
  const rows = parts.map((part) => {
    const row = document.createElement('div');
    row.className = 'hardware-row';
    const type = document.createElement('span');
    type.className = 'hardware-type';
    type.textContent = part.type || 'COMPONENT';
    const name = document.createElement('strong');
    name.textContent = part.name || 'Unknown component';
    const detail = document.createElement('span');
    detail.className = 'hardware-detail';
    detail.textContent = part.detail || 'Details unavailable';
    row.append(type, name, detail);
    return row;
  });
  list.replaceChildren(...rows);
}

function update(data) {
  const cpuTemp = data.temperatures.cpu;
  const gpuTemp = data.temperatures.gpu;
  setText('cpu-temp', cpuTemp.value == null ? '--' : Math.round(cpuTemp.value));
  setText('gpu-temp', gpuTemp.value == null ? '--' : Math.round(gpuTemp.value));
  setSensorStatus('cpu-status', cpuTemp.available);
  setSensorStatus('gpu-status', gpuTemp.available);
  setText('cpu-name', cpuTemp.label || 'Processor temperature');
  setText('gpu-name', gpuTemp.label || 'Graphics temperature');
  const cpuUsage = metric(data.cpu);
  const gpuUsage = metric(data.gpuUsage);
  setText('cpu-use', cpuUsage === null ? '--%' : `${cpuUsage.toFixed(0)}%`);
  setText('gpu-use', gpuUsage === null ? '--%' : `${gpuUsage.toFixed(0)}%`);
  updateUtilizationChart('cpu', cpuUsage);
  updateUtilizationChart('gpu', gpuUsage);
  setText('memory-detail', `${formatBytes(data.memory.used)} / ${formatBytes(data.memory.total)}`);
  setText('memory-free', `${formatBytes(data.memory.available)} free`);
  const memoryUsage = metric(data.memory.usedPercent);
  const diskUsage = metric(data.disk);
  setText('memory-use', memoryUsage === null ? '--%' : `${memoryUsage.toFixed(0)}%`);
  updateMiniChart('memory', memoryUsage);
  setText('disk-use', diskUsage === null ? '--%' : `${diskUsage.toFixed(0)}%`);
  setText('disk-state', diskUsage === null ? 'Unavailable' : diskUsage > 75 ? 'Busy' : 'Nominal');
  updateMiniChart('disk', diskUsage);
  const networkRate = Number(data.network.bytesPerSecond) || 0;
  setText('network-speed', formatRate(networkRate));
  setText('network-state', networkRate > 1024 * 1024 ? 'Active' : networkRate > 1024 ? 'Quiet' : 'Idle');
  updateProcessList(data.processes);
  updateHardwareList(data.hardware);
  setText('updated-at', `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`);
}

async function refresh() {
  if (refreshInFlight) return;
  refreshInFlight = true;
  const requestStartedAt = performance.now();
  clearTimeout(pollTimer);
  $('refresh-button').disabled = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const endpoint = monitorEndpoint();
    const response = await fetch(endpoint, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error(`Monitor returned HTTP ${response.status}`);
    update(await response.json());
    monitorOnline = true;
    setText('connection-label', 'Local monitor online');
    $('connection-dot').classList.remove('is-offline');
  } catch (error) {
    monitorOnline = false;
    setText('connection-label', 'Monitor offline · start Click to Open.bat');
    setText('refresh-rate', 'Retrying in 5s');
    $('connection-dot').classList.add('is-offline');
    updateUtilizationChart('cpu', null);
    updateUtilizationChart('gpu', null);
    updateMiniChart('memory', null);
    updateMiniChart('disk', null);
  } finally {
    clearTimeout(timeout);
    refreshInFlight = false;
    $('refresh-button').disabled = false;
    if (autoRefresh) {
      const elapsed = performance.now() - requestStartedAt;
      scheduleRefresh(monitorOnline ? Math.max(0, refreshIntervalMs - elapsed) : retryIntervalMs);
    }
  }
}

$('refresh-button').addEventListener('click', () => refresh());
$('monitor-button').addEventListener('click', () => {
  $('monitor-address').value = getMonitorAddress();
  $('monitor-dialog').showModal();
});
$('monitor-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (saveMonitorAddress($('monitor-address').value)) {
    $('monitor-dialog').close();
    refresh();
  } else {
    $('monitor-address').setCustomValidity('Enter a valid http:// or https:// monitor address.');
    $('monitor-address').reportValidity();
  }
});
$('monitor-address').addEventListener('input', (event) => event.currentTarget.setCustomValidity(''));
$('monitor-reset').addEventListener('click', () => {
  localStorage.removeItem(monitorStorageKey);
  $('monitor-dialog').close();
  refresh();
});
$('pause-button').addEventListener('click', (event) => {
  autoRefresh = !autoRefresh;
  event.currentTarget.textContent = autoRefresh ? 'Pause' : 'Resume';
  event.currentTarget.setAttribute('aria-pressed', String(!autoRefresh));
  setText('refresh-rate', autoRefresh ? `Live · ${refreshIntervalMs / 1000}s target` : 'Paused · refresh manually');
  if (autoRefresh) refresh();
  else clearTimeout(pollTimer);
});

function scheduleRefresh(delay) {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(() => refresh(), delay);
}

setText('refresh-rate', `Live · ${refreshIntervalMs / 1000}s target`);
refresh();
