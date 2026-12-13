const COLS = 6; // Number of columns
const ROWS = 4; // Number of rows
const CELL_SIZE = 120; // Must match CSS .table-cell width/height
const SPACING = 30;    // Must match CSS .table border-spacing
const SIDEBAR_WIDTH = 300; // Sidebar width defined in CSS

window.addEventListener('DOMContentLoaded', async () => {
  const container = document.getElementById('matrix');
  container.className = 'table'; // Ensure the container has the correct class

  let matrix = [];
  try {
    matrix = await window.electronAPI.getMatrixConfig();
  } catch (err) {
    console.error('Failed to load matrix config', err);
  }

  let idx = 0;
  for (let y = 0; y < ROWS; y++) {
    const row = document.createElement('div');
    row.className = 'table-row';

    for (let x = 0; x < COLS; x++) {
      const cell = document.createElement('div');
      cell.className = 'table-cell';

      if (idx < matrix.length) {
        const item = matrix[idx];

        // Check if the item is empty
        if (item.icon || item.label || item.action) {
          const el = document.createElement('a');
          el.tabIndex = 0;
          el.dataset.x = x;
          el.dataset.y = y;
          if (x === 0 && y === 0) el.id = 'initial-focus';

          // If item.type is 'link', open it in external Edge kiosk mode
          if (item.type === 'link') {
            el.href = '#';
            el.onclick = (e) => {
              e.preventDefault();
              console.log(`Link item clicked: ${item.label}, action: ${item.action}. Attempting to open in external kiosk mode.`);
              if (window.electronAPI && typeof window.electronAPI.openLinkInKiosk === 'function') {
                window.electronAPI.openLinkInKiosk(item.action, item.vpn);
              } else {
                console.error('electronAPI.openLinkInKiosk is not available. Check preload.js and contextIsolation settings.');
              }
            };
          } else if (item.type === 'command' && window.electronAPI && typeof window.electronAPI.systemCommand === 'function') {
            el.href = '#';
            el.onclick = (e) => {
              e.preventDefault();
              window.electronAPI?.systemCommand?.(item.action);
            };
          }

          const img = document.createElement('img');
          img.className = 'big';
          img.src = `../config/icons/${item.icon}`;
          img.alt = item.label;

          const titleDiv = document.createElement('div');
          titleDiv.id = 'title';
          titleDiv.textContent = item.label;

          el.appendChild(img);
          el.appendChild(titleDiv);
          cell.appendChild(el);
        }
      }

      row.appendChild(cell);
      idx++;
    }

    container.appendChild(row);
  }

  // Set initial focus
  const initial = document.getElementById('initial-focus');
  if (initial) initial.focus();

  // scale the matrix after it has been built
  scaleMatrix();
});

function scaleMatrix() {
  const matrixWidth = COLS * CELL_SIZE + SPACING * (COLS + 1);
  const matrixHeight = ROWS * CELL_SIZE + SPACING * (ROWS + 1);
  const availableWidth = window.innerWidth - SIDEBAR_WIDTH;
  const availableHeight = window.innerHeight;
  const scale = Math.min(availableWidth / matrixWidth, availableHeight / matrixHeight, 1);
  document.documentElement.style.setProperty('--matrix-scale', scale);
}

window.addEventListener('resize', scaleMatrix);

// Keyboard navigation
document.addEventListener('keydown', function (e) {
  const focused = document.activeElement;
  if (!focused || !focused.dataset.x) return;
  let x = parseInt(focused.dataset.x);
  let y = parseInt(focused.dataset.y);

  do {
    if (e.key === 'ArrowRight') x = (x + 1) % COLS;
    if (e.key === 'ArrowLeft') x = (x - 1 + COLS) % COLS;
    if (e.key === 'ArrowDown') y = (y + 1) % ROWS;
    if (e.key === 'ArrowUp') y = (y - 1 + ROWS) % ROWS;

    var next = document.querySelector('a[data-x="' + x + '"][data-y="' + y + '"]');
  } while (!next); // Skip empty cells

  if (next) next.focus();
});

function updateFancyClock() {
  const now = new Date();
  const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const dateStr = now.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

  const timeElem = document.getElementById('clock-time');
  const dateElem = document.getElementById('clock-date');
  if (timeElem && dateElem) {
    timeElem.textContent = timeStr;
    dateElem.textContent = dateStr;
  }
}

function renderGeolocation(geo) {
  const element = document.getElementById('geo-details');
  if (!element) return;
  if (!geo || geo.ip === 'N/A') {
    element.textContent = 'Unable to fetch location.';
    return;
  }

  element.replaceChildren();
  if (geo.flagUrl) {
    const flag = document.createElement('img');
    flag.src = geo.flagUrl;
    flag.alt = geo.country + ' flag';
    flag.onerror = () => flag.remove();
    element.append(flag);
  }
  element.append([geo.country, geo.city].filter(Boolean).join(' - '),
    document.createElement('br'), 'IP: ' + geo.ip);
}

// Ignore results from requests started before a newer refresh (e.g. a VPN change).
let latestSidebar = 0;
let latestLocation = 0;

async function refreshSidebarWidgets() {
  const sidebar = ++latestSidebar;
  const location = ++latestLocation;
  const sysDetails = document.getElementById('sys-details');
  try {
    const details = await window.electronAPI.getSystemDetails();
    if (sidebar !== latestSidebar) return;
    if (location === latestLocation) renderGeolocation(details.geo);
    if (!sysDetails) return;
    sysDetails.innerHTML = `
      <b>Uptime:</b> ${details.uptime}<br>
      <b>Memory:</b> ${details.memUsed} / ${details.memTotal} MB<br>
      <b>Disk:</b> ${details.diskUsed} / ${details.diskTotal} GB<br>
      <b>IP:</b> ${details.ip}<br>
      <b>MTU:</b> ${details.mtu}<br>
      <b>Gateway:</b> ${details.gateway}
      `;
  } catch {
    if (sidebar === latestSidebar && sysDetails) sysDetails.textContent = 'Unable to fetch system info.';
    if (location === latestLocation) renderGeolocation(null);
  }
}

async function refreshGeolocation() {
  const location = ++latestLocation;
  const geo = await window.electronAPI.getGeolocation().catch(() => null);
  if (location === latestLocation) renderGeolocation(geo);
}

window.addEventListener('DOMContentLoaded', () => {
  updateFancyClock();
  setInterval(updateFancyClock, 60000);

  refreshSidebarWidgets();
  setInterval(refreshSidebarWidgets, 600000); // every 10 minutes
});

window.electronAPI?.onRefreshSidebar?.(refreshSidebarWidgets);
window.electronAPI?.onRefreshGeolocation?.(refreshGeolocation);

// Listen for activity indicator updates from the main process
if (window.electronAPI && window.electronAPI.onSetActivityIndicator) {
  const activityIndicator = document.getElementById('activity-indicator');
  const activityDetails = document.getElementById('activity-details');

  window.electronAPI.onSetActivityIndicator((event, options) => {
    if (options && options.visible) {
      activityDetails.textContent = options.text || 'Processing...';
      activityIndicator.style.display = 'block';
    } else {
      activityIndicator.style.display = 'none';
    }
  });
}
