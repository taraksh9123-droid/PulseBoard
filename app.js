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
const configuredMonitor = normalizeMonitorAddress(queryMonitor) || normalizeMonitorAddress(localStorage.getItem(monitorStorageKey));
const hostedBrowserOnly = !configuredMonitor && !(window.location.protocol === 'http:' && isLocalMonitorHost(window.location.hostname));

function isLocalMonitorHost(hostname) {
  const normalized = hostname.toLowerCase();
  if (normalized === 'localhost' || normalized === '127.0.0.1' || normalized.endsWith('.local')) return true;
  const octets = normalized.split('.').map(Number);
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false;
  return octets[0] === 10 ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
    (octets[0] === 192 && octets[1] === 168);
}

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
  $('cpu-caption').textContent = 'UTILIZATION';
  $('gpu-caption').textContent = 'UTILIZATION';
  $('memory-caption').textContent = 'MEMORY';
  $('disk-caption').textContent = 'DISK ACTIVITY';
  $('network-caption').textContent = 'NETWORK';
  $('process-heading').textContent = 'Top processes';
  $('process-sort').textContent = 'Sorted by CPU';
  $('hardware-heading').textContent = 'Hardware inventory';
  $('performance-heading').textContent = 'System performance';
  $('pause-button').hidden = false;
  $('cpu-chart-empty-label').textContent = 'Waiting for utilization data';
  $('gpu-chart-empty-label').textContent = 'GPU sensor unavailable';
  setText('privacy-note', 'Temperatures require a supported hardware sensor provider.');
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

function updateBrowserOnly() {
  const cores = Number(navigator.hardwareConcurrency) || null;
  const memoryGb = Number(navigator.deviceMemory) || null;
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const platform = navigator.userAgentData?.platform || navigator.platform || 'Unknown';
  const browser = navigator.userAgentData?.brands?.map((brand) => brand.brand).filter((brand) => !/Not.?A.?Brand/i.test(brand)).join(', ') || 'Chrome-compatible browser';
  const viewport = `${window.screen.width} × ${window.screen.height}`;
  const effectiveType = connection?.effectiveType ? connection.effectiveType.toUpperCase() : 'Unavailable';
  const downlink = Number(connection?.downlink);
  const downlinkText = Number.isFinite(downlink) && downlink > 0 ? `Estimated up to ${downlink} Mbps` : 'Not exposed by this browser';

  setText('cpu-caption', 'LOGICAL PROCESSORS');
  setText('cpu-use', cores ? String(cores) : 'Unavailable');
  setText('cpu-name', 'Chrome reports count only');
  setText('cpu-temp', '--');
  setSensorStatus('cpu-status', false);
  setText('cpu-chart-empty-label', 'Whole-system CPU not exposed');
  setText('gpu-caption', 'SYSTEM GPU LOAD');
  setText('gpu-use', 'Unavailable');
  setText('gpu-name', 'Not exposed to web pages');
  setText('gpu-temp', '--');
  setSensorStatus('gpu-status', false);
  setText('gpu-chart-empty-label', 'GPU utilization not exposed');
  updateUtilizationChart('cpu', null);
  updateUtilizationChart('gpu', null);

  setText('memory-caption', 'DEVICE MEMORY CLASS');
  setText('memory-use', memoryGb ? `~${memoryGb} GB` : 'Unavailable');
  setText('memory-detail', 'Approximate device class');
  setText('memory-free', 'Usage not exposed');
  updateMiniChart('memory', null);
  setText('disk-caption', 'DISK ACTIVITY');
  setText('disk-use', 'Unavailable');
  setText('disk-state', 'Not exposed to web pages');
  updateMiniChart('disk', null);
  setText('network-caption', 'NETWORK ESTIMATE');
  setText('network-speed', downlinkText);
  setText('network-state', effectiveType);
  setText('performance-heading', 'Browser-visible information');
  setText('process-heading', 'System processes');
  setText('process-sort', 'Not exposed to web pages');
  updateProcessList([]);
  $('process-list').firstElementChild.textContent = 'Chrome does not expose system processes or whole-device CPU usage to websites.';
  setText('hardware-heading', 'Browser-visible device info');
  updateHardwareList([
    { type: 'PLATFORM', name: platform, detail: 'Reported by the browser' },
    { type: 'BROWSER', name: browser, detail: 'Browser brand information' },
    { type: 'DISPLAY', name: viewport, detail: 'Screen resolution in CSS pixels' },
    { type: 'PROCESSOR', name: cores ? `${cores} logical processors` : 'Unavailable', detail: 'Count only; no system utilization' },
    { type: 'MEMORY', name: memoryGb ? `About ${memoryGb} GB` : 'Unavailable', detail: 'Approximate memory class; no usage data' },
    { type: 'NETWORK', name: effectiveType, detail: downlinkText }
  ]);
  setText('updated-at', `Checked ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`);
  setText('connection-label', 'Browser-only · no app needed');
  setText('refresh-rate', 'Limited browser data');
  setText('privacy-note', 'Chrome has no permission for full system metrics; use a local monitor app.');
  $('connection-dot').classList.remove('is-offline');
  $('pause-button').hidden = true;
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
    if (hostedBrowserOnly) {
      updateBrowserOnly();
      return;
    }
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
    if (autoRefresh && !hostedBrowserOnly) {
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
