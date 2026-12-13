const { app, BrowserWindow, ipcMain, session } = require('electron');
const path = require('path');
const { exec, execSync } = require('child_process');
const os = require('os');
const sudo = require('sudo-prompt');
const fs = require('fs');

// Check for the --clear-cache command line argument
const shouldClearCache = process.argv.includes('--clear-cache');

let mainWindow;
let configWindow = null; // To hold the reference to the config window

// Helper to get the correct path to unpacked resources in development and production.
// This function ensures that scripts are found whether the app is running from source
// or from a packaged distribution (like win-unpacked), without hardcoding any paths.
function getResourcePath(relativePath) {
  if (app.isPackaged) {
    // In a packaged app, unpacked files are in 'resources/app.asar.unpacked'
    return path.join(process.resourcesPath, 'app.asar.unpacked', relativePath);
  }
  // In development, files are relative to the project root
  return path.join(__dirname, relativePath);
}

// Define path for psshutdown for easier management, using the resource helper.
const psshutdownPath = getResourcePath('tools/psshutdown.exe');
// Path to the matrix configuration JSON
const matrixConfigPath = getResourcePath('config/matrix.json');
// Matrix dimensions used by the frontend (startpage/script.js)
const MATRIX_COLS = 6;
const MATRIX_ROWS = 4;
const MATRIX_SIZE = MATRIX_COLS * MATRIX_ROWS;

function validateMatrixConfig(data) {
  if (!Array.isArray(data)) {
    console.error('matrix.json is not an array');
    return Array.from({ length: MATRIX_SIZE }, () => ({ icon: '', label: '', type: 'link', action: '' }));
  }

  if (data.length !== MATRIX_SIZE) {
    console.error(`matrix.json must contain exactly ${MATRIX_SIZE} entries (got ${data.length})`);
  }

  const sanitized = [];
  for (let i = 0; i < MATRIX_SIZE; i++) {
    const item = data[i];
    if (
      item &&
      typeof item === 'object' &&
      typeof item.icon === 'string' &&
      typeof item.label === 'string' &&
      typeof item.type === 'string' &&
      typeof item.action === 'string' &&
      ['link', 'command'].includes(item.type) &&
      (item.vpn === undefined || item.vpn === 'on' || item.vpn === 'off')
    ) {
      sanitized.push(item);
    } else {
      if (item !== undefined) {
        console.error(`Invalid entry in matrix.json at index ${i}`);
      }
      sanitized.push({ icon: '', label: '', type: 'link', action: '' });
    }
  }
  return sanitized;
}

// Set the userData path to "user_data" folder in the application directory
// PP fix the userData location: const appFolderPath = path.join(__dirname, 'user_data');
// PP old one: app.setPath('userData', appFolderPath);

app.setPath('userData', 'C:\\HTPC\\htpc-kiosk\\user_data')
const userDataDir = 'C:\\HTPC\\htpc-kiosk\\user_data'

if (!fs.existsSync(userDataDir)) {
  fs.mkdirSync(userDataDir, { recursive: true })
}
app.setPath('userData', userDataDir)



const START_PAGE_URL = 'file://' + path.join(__dirname, 'startpage', 'index.html');

function createWindow() {

  const { screen } = require('electron');
  const display = screen.getPrimaryDisplay();

  mainWindow = new BrowserWindow({ 
    x: display.bounds.x,
    y: display.bounds.y,
    fullscreen: true,
    frame: false,
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });
  
  mainWindow.loadURL(START_PAGE_URL);
  
  mainWindow.once('ready-to-show', () => {
    // The window should already be fullscreen due to constructor options.
    // If maximize() is still needed for some reason, it can stay.
    // mainWindow.maximize(); 

    // Attach input event listener once webContents are available and window is shown
    mainWindow.webContents.on('before-input-event', (event, input) => {
      if (input.key === 'Escape') {
        // Navigate to starting page on Escape key press
        event.preventDefault();
        if (mainWindow.webContents.getURL() !== START_PAGE_URL) {
          mainWindow.loadURL(START_PAGE_URL);
        }
      } else if (input.key === 'ContextMenu') {
        // Emulate Tab key on ContextMenu key press
        event.preventDefault();
        mainWindow.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
        mainWindow.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
      } else if (input.key === 'BrowserBack') {
        // Navigate back in history on BrowserBack key press
        event.preventDefault();
        if (mainWindow.webContents.canGoBack()) {
          mainWindow.webContents.goBack();
        }
      } else if (input.key === 'F4' && input.alt) {
        // Block Alt+F4 to prevent external closure
        event.preventDefault();
      }
      else if (input.key === 'q' && input.control) {
        // Quit application on Ctrl+Q
        event.preventDefault();
        app.quit();
      }
    });
  });
}

app.whenReady().then(async () => {
  if (shouldClearCache) {
    await session.defaultSession.clearCache();
    console.log('Cache cleared successfully via --clear-cache flag.');
  }

  createWindow();

  // console.log('Cookies and web data are saved in:', app.getPath('userData'));

  // IPC handler: launch Microsoft Edge in kiosk mode for a given URL
  ipcMain.on('open-link-in-kiosk', async (event, url, vpnRequired) => {
    console.log(`IPC message received: open-link-in-kiosk for URL: ${url}`);

    // If a VPN state is required, verify it before opening the link
    if (vpnRequired === 'on' || vpnRequired === 'off') {
    // Show indicator before  showing the confirmation dialog
    mainWindow.webContents.send('set-activity-indicator', { visible: true, text: 'Checking VPN...' });
    // Detect current status
    const current = await getVPNStatus();
    // Hide indicator before  showing the confirmation dialog
    mainWindow.webContents.send('set-activity-indicator', { visible: false });
      
      
      console.log(`VPN requirement: ${vpnRequired}, current status: ${current}`);
      if (current !== vpnRequired) {
        const result = await showCustomDialog({
          title: 'VPN Check',
          message: `VPN is ${current.toUpperCase()} but this link requires VPN ${vpnRequired.toUpperCase()}. Continue?`,
          okText: 'OK',
          cancelText: 'Cancel'
        });
        if (result !== 'ok') {
          console.log('User cancelled link due to VPN mismatch.');
          return;
        }
      }
    }
    const edgePath = '"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"';
    const args = `--edge-kiosk-type=fullscreen --new-window --start-fullscreen --app "${url}" --no-first-run`;
    const command = `${edgePath} ${args}`;

    console.log('Executing command:', command);

    exec(command, (error, stdout, stderr) => {
      if (error) {
        console.error('Error launching Edge:', error);
        console.error('stderr:', stderr);
        return;
      }
      console.log('Edge launched successfully:', stdout);
      // Refresh both widgets when returning to the main window.
      if (mainWindow) {
        mainWindow.webContents.send('refresh-sidebar');
      }
    });
  });

  const defaultSession = session.defaultSession;
  app.on('before-quit', () => {
    defaultSession.cookies.flushStore().catch((error) => {
      console.error('Error flushing cookies:', error);
    });
  });
});

// Helper: Get current gateway using PowerShell (Windows only)
async function getCurrentGateway() {
  try {
    const output = execSync(`powershell -Command "(Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -ne $null }).IPv4DefaultGateway.NextHop"`).toString().trim();
    if (output) return output;
  } catch (e) {
    // ignore
  }
  return null;
}

// Helper: Determine VPN status
async function getVPNStatus() {
  const gw = await getCurrentGateway();
  console.log('Detected gateway:', gw);
  if (gw === '192.168.8.1') return 'on';
  if (gw === '192.168.0.1') return 'off';
  return 'unknown';
}

// Helper: Toggle VPN
function toggleVPN(targetMode, callback) {
  // Move VPN configurations from the PS1 script to here for easier management.
  const vpnConfigs = {
    on: {
      ipAddress: "192.168.8.6",
      prefixLength: 24,
      gateway: "192.168.8.1",
      dns: "8.8.8.8",
      interfaceAlias: "Ethernet", // This could be made dynamic
      mtu: 1420                   // <-- Add MTU here
    },
    off: {
      ipAddress: "192.168.0.6",
      prefixLength: 24,
      gateway: "192.168.0.1",
      dns: "8.8.8.8",
      interfaceAlias: "Ethernet",
      mtu: 1420                   // <-- And here
    }
  };

  const config = vpnConfigs[targetMode];
  if (!config) {
    const err = new Error(`Invalid VPN mode: ${targetMode}`);
    console.error('VPN toggle error:', err);
    callback && callback('error', err);
    return;
  }

  // Use the generic set-network-config.ps1 script
  const scriptPath = getResourcePath('scripts/set-network-config.ps1');
  const command = `powershell.exe -ExecutionPolicy Bypass -File "${scriptPath}" -InterfaceAlias "${config.interfaceAlias}" -IPAddress "${config.ipAddress}" -PrefixLength ${config.prefixLength} -Gateway "${config.gateway}" -DNS "${config.dns}" -MTU ${config.mtu}`;

  sudo.exec(command, { name: 'HTPC VPN Switcher' }, (err, stdout, stderr) => {
    if (err || stderr) {
      const errorMessage = (err ? err.message : stderr).trim();
      console.error('VPN toggle error:', errorMessage);
      callback && callback('error', errorMessage);
    } else {
      console.log('VPN script output:', stdout);
      callback && callback('ok', stdout);
    }
  });
}

// Add handler for system commands (sleep, shutdown, kodi, etc.)
ipcMain.on('system-command', async (event, cmd) => {
  console.log(`IPC message received: system-command, cmd: ${cmd}`);
  if (cmd === 'sleep') {
    const result = await showCustomDialog({
      title: 'Sleep',
      message: 'Are you sure you want to put the system to sleep?',
      okText: 'OK',
      cancelText: 'Cancel'
    });
    if (result === 'ok') {
      // Reverted to use psshutdown.exe for proper sleep functionality.
      exec(`"${psshutdownPath}" -d -t 0`, (error, stdout, stderr) => {
        if (error) {
          console.error('Error executing sleep command:', error);
          return;
        }
        console.log('Sleep command executed successfully.', stdout);
      });
    } else {
      console.log('Sleep action cancelled by user.');
    }
  } else if (cmd === 'shutdown') {
    const result = await showCustomDialog({
      title: 'Shutdown',
      message: 'Are you sure you want to shutdown the system?',
      okText: 'OK',
      cancelText: 'Cancel'
    });
    if (result === 'ok') {
      exec('shutdown /s /t 0', (error, stdout, stderr) => {
        if (error) {
          console.error('Error executing shutdown command:', error);
          return;
        }
        console.log('Shutdown command executed successfully.', stdout);
      });
    } else {
      console.log('Shutdown action cancelled by user.');
    }
  } else if (cmd === 'reboot') {
    const result = await showCustomDialog({
      title: 'Reboot',
      message: 'Are you sure you want to close the application (reboot action)?',
      okText: 'OK',
      cancelText: 'Cancel'
    });
    if (result === 'ok') {
      exec('shutdown /r /t 0', (error, stdout, stderr) => {
        if (error) {
          console.error('Error executing reboot command:', error);
          return;
        }
        console.log('Reboot command executed successfully.', stdout);
      });
    } else {
      console.log('Reboot action cancelled by user.');
    }
  } else if (cmd === 'kodi') {
    exec('"C:\\Program Files\\Kodi\\kodi.exe"', (error, stdout, stderr) => {
      if (error) {
        console.error('Error executing kodi command:', error);
        return;
      }
      console.log('Kodi launched successfully.', stdout);
    });
  } else if (cmd === 'VPN') {
    // Show indicator while checking status
    mainWindow.webContents.send('set-activity-indicator', { visible: true, text: 'Checking VPN...' });

    // Detect current status
    const status = await getVPNStatus();

    // Hide indicator before  showing the confirmation dialog
    mainWindow.webContents.send('set-activity-indicator', { visible: false });

    let nextMode, msg;
    if (status === 'on') {
      nextMode = 'off';
      msg = 'VPN is currently ON. Do you want to turn it OFF?';
    } else if (status === 'off') {
      nextMode = 'on';
      msg = 'VPN is currently OFF. Do you want to turn it ON?';
    } else {
      nextMode = null;
      msg = 'Unable to detect VPN status. Try to toggle anyway?';
    }

    const result = await showCustomDialog({
      title: 'VPN Toggle',
      message: msg,
      okText: 'OK',
      cancelText: 'Cancel'
    });

    if (result === 'ok' && nextMode) {
      // Show indicator again for the toggle operation
      mainWindow.webContents.send('set-activity-indicator', { visible: true, text: `Switching VPN ${nextMode. toUpperCase()}...` });

      toggleVPN(nextMode, (status, output) => {
        // Hide indicator when toggle operation is complete
        mainWindow.webContents.send('set-activity-indicator', { visible: false });

        if (status === 'ok') {
          mainWindow.webContents.send('refresh-sidebar');
          showCustomDialog({
            title: 'VPN',
            message: `VPN switched ${nextMode.toUpperCase()} successfully.`,
            okText: 'OK'
          });
        } else {
          showCustomDialog({
            title: 'VPN Error',
            message: `Failed to switch VPN: ${output}`,
            okText: 'OK'
          });
        }
      });
    } else if (result === 'ok' && !nextMode) {
      showCustomDialog({
        title: 'VPN',
        message: 'Could not detect VPN status. Please check your network.',
        okText: 'OK'
      });
    } else {
      console.log('VPN toggle cancelled by user.');
    }
    return;
  } else if (cmd === 'info') {
    showInfoDialog();
  } else if (cmd === 'setup') {
    mainWindow.webContents.send('set-activity-indicator', { visible: true, text: 'Loading Config...' });
    showConfigDialog();
  } else {
    console.error('Unknown system command:', cmd);
  }
});

// Handler to relay activity indicator changes from any window to the main window
ipcMain.on('set-activity-indicator', (event, options) => {
  if (mainWindow) {
    mainWindow.webContents.send('set-activity-indicator', options);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

async function showCustomDialog(options) {
  return new Promise((resolve) => {
    const dialogId = `dialog-${Date.now()}-${Math.random()}`;
    const modal = new BrowserWindow({
      parent: mainWindow,
      modal: true,
      width: 600,
      height: 200,
      minWidth: 400,
      minHeight: 150,
      maxWidth: 900,
      maxHeight: 600,
      frame: false,
      alwaysOnTop: true,
      resizable: true,
      transparent: true,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(__dirname, 'dialog-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      }
    });
    modal.loadFile(path.join(__dirname, 'startpage', 'dialog.html'));
    modal.webContents.once('did-finish-load', () => {
      modal.webContents.send('dialog-options', { ...options, id: dialogId });
    });
    ipcMain.once(`dialog-response-${dialogId}`, (event, response) => {
      resolve(response);
      modal.close();
    });
  });
}

// Show information dialog
function showInfoDialog() {
  mainWindow.webContents.send('set-activity-indicator', { visible: true, text: 'Fetching system info...' });
  const infoWin = new BrowserWindow({
    parent: mainWindow,
    width: 700,
    height: 600,
    frame: false,
    alwaysOnTop: true,
    resizable: false,
    transparent: false,
    backgroundColor: '#111',
    webPreferences: {
      preload: path.join(__dirname, 'info-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    }
  });
  infoWin.loadFile(path.join(__dirname, 'startpage', 'info.html'));

  ipcMain.once('info-close', () => {
    mainWindow.webContents.send('set-activity-indicator', { visible: false });  
    infoWin.close();
    // Trigger geolocation refresh on main window
    if (mainWindow) mainWindow.webContents.send('refresh-geolocation');
  });
}

async function getGeolocation() {
  try {
    const response = await fetch('https://ipwho.is/', { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const { success, country, city, ip, flag } = await response.json();
    if (success !== true || typeof country !== 'string' || !country || typeof ip !== 'string' || !ip) {
      throw new Error('Invalid geolocation response');
    }

    const geo = { country, city: typeof city === 'string' ? city : '', ip };
    if (typeof flag?.img === 'string' && flag.img.startsWith('https://')) {
      geo.flagUrl = flag.img;
    }
    return geo;
  } catch (error) {
    console.warn('Geolocation lookup failed:', error.message);
    return { country: 'N/A', city: '', ip: 'N/A' };
  }
}

ipcMain.handle('get-geolocation', getGeolocation);

ipcMain.handle('get-system-details', async () => {
  const geolocation = getGeolocation();
  // 1. Get Uptime and Memory from Node.js os module (fast)
  const uptimeSec = process.uptime();
  const uptimeH = Math.floor(uptimeSec / 3600);
  const uptimeM = Math.floor((uptimeSec % 3600) / 60);
  const totalMem = os.totalmem();
  const freeMem = os.freemem();

  // 2. Get all network info with one efficient PowerShell script
  const networkInfo = await new Promise(resolve => {
    const scriptPath = getResourcePath('scripts/get-network-config.ps1');
    exec(`powershell.exe -ExecutionPolicy Bypass -File "${scriptPath}"`, (error, stdout) => {
      if (error) return resolve({ ipAddress: 'N/A', gateway: 'N/A', dns: 'N/A', adapterType: 'N/A' });
      try {
        resolve(JSON.parse(stdout));
      } catch (e) {
        resolve({ ipAddress: 'N/A', gateway: 'N/A', dns: 'N/A', adapterType: 'N/A' });
      }
    });
  });

  // 3. Get Disk info with one WMIC call
  const diskInfo = await new Promise(resolve => {
    exec(`wmic logicaldisk where "DeviceID='C:'" get FreeSpace,Size /format:csv`, (err, stdout) => {
      if (err) return resolve({ total: 0, free: 0 });
      const lines = stdout.trim().split('\n');
      const dataLine = lines.find(line => /\d+,\d+/.test(line));
      if (dataLine) {
        const [, free, total] = dataLine.trim().split(',');
        resolve({ total: parseInt(total, 10), free: parseInt(free, 10) });
      } else {
        resolve({ total: 0, free: 0 });
      }
    });
  });

  // 4. Construct and return the final JSON object
  return {
    ip: networkInfo.ipAddress || 'N/A',
    mtu: networkInfo.mtu || 'N/A',
    gateway: networkInfo.gateway || 'N/A',
    dns: networkInfo.dns || 'N/A',
    adapterType: networkInfo.adapterType || 'N/A',
    uptime: `${uptimeH}h ${uptimeM}m`,
    memUsed: Math.round((totalMem - freeMem) / 1024 / 1024),
    memTotal: Math.round(totalMem / 1024 / 1024),
    diskUsed: diskInfo.total ? Math.round((diskInfo.total - diskInfo.free) / 1024 / 1024 / 1024) : 'N/A',
    diskTotal: diskInfo.total ? Math.round(diskInfo.total / 1024 / 1024 / 1024) : 'N/A',
    geo: await geolocation
  };
});

function showConfigDialog() {
  if (configWindow) {
    configWindow.focus();
    return;
  }

  configWindow = new BrowserWindow({
    width: 900,
    height: 640,
    modal: true,
    parent: mainWindow,
    frame: false,
    transparent: true,
    show: false,
    webPreferences: {
      // Use the dedicated, secure preload script for this window
      preload: path.join(__dirname, 'config-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    }
  });

  configWindow.loadFile(path.join(__dirname, 'startpage/config.html'));

  configWindow.once('ready-to-show', () => {
    configWindow.show();
  });

  configWindow.on('closed', () => {
    configWindow = null;
    // Refresh sidebar in case network settings changed
    mainWindow.webContents.send('refresh-sidebar');
  });
}

// IPC handler to get current network configuration
ipcMain.handle('get-network-config', async () => {
  const scriptPath = getResourcePath('scripts/get-network-config.ps1');
  return new Promise((resolve, reject) => {
    exec(`powershell.exe -ExecutionPolicy Bypass -File "${scriptPath}"`, (error, stdout, stderr) => {
      if (error) {
        console.error(`get-network-config exec error: ${error}`);
        return reject({ error: `Script execution failed: ${error.message}` });
      }
      try {
        const data = JSON.parse(stdout);
        if (data.error) {
          console.error('Error from get-network-config.ps1:', data.error);
          return reject({ error: data.error });
        }
        resolve(data);
      } catch (e) {
        console.error('Failed to parse JSON from get-network-config.ps1:', e, 'Raw stdout:', stdout);
        reject({ error: 'Failed to parse network configuration.' });
      }
    });
  });
});

// IPC handler to set network configuration with admin rights
ipcMain.handle('set-network-config', async (event, config) => {
  const scriptPath = getResourcePath('scripts/set-network-config.ps1');
  const mtuParam = config.mtu && String(config.mtu).trim() !== '' ? ` -MTU ${config.mtu}` : '';
  const command = `powershell.exe -ExecutionPolicy Bypass -File "${scriptPath}" -InterfaceAlias "${config.interfaceAlias}" -IPAddress "${config.ipAddress}" -PrefixLength ${config.prefixLength} -Gateway "${config.gateway}" -DNS "${config.dns}"${mtuParam}`;

  const sudoOptions = {
    name: 'HTPC Kiosk Network Setup',
  };

  return new Promise((resolve, reject) => {
    sudo.exec(command, sudoOptions, (error, stdout, stderr) => {
      if (error || stderr) {
        const errorMessage = (error ? error.message : stderr).trim();
        console.error(`sudo-prompt error: ${errorMessage}`);
        return reject({ error: `Failed to apply settings: ${errorMessage}` });
      }
      resolve({ success: true, message: 'Network settings applied successfully.' });
    });
  });
});

// IPC handler to load the matrix configuration JSON
ipcMain.handle('load-matrix-config', async () => {
  try {
    const raw = fs.readFileSync(matrixConfigPath, 'utf8');
    const data = JSON.parse(raw);
    return validateMatrixConfig(data);
  } catch (err) {
    console.error('Failed to load matrix config:', err);
    return validateMatrixConfig([]);
  }
});

// IPC handler to close the config window from the renderer
ipcMain.on('config-close', () => {
  if (configWindow) configWindow.close();
});
