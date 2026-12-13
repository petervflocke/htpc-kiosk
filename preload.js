const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  systemCommand: (cmd) => ipcRenderer.send('system-command', cmd),
  openLinkInKiosk: (url, vpn) => ipcRenderer.send('open-link-in-kiosk', url, vpn),
  getSystemDetails: () => ipcRenderer.invoke('get-system-details'),
  getGeolocation: () => ipcRenderer.invoke('get-geolocation'),
  getMatrixConfig: () => ipcRenderer.invoke('load-matrix-config'),
  onRefreshGeolocation: (callback) => ipcRenderer.on('refresh-geolocation', callback),
  onRefreshSidebar: (callback) => ipcRenderer.on('refresh-sidebar', callback),
  onSetActivityIndicator: (callback) => ipcRenderer.on('set-activity-indicator', callback),
});
