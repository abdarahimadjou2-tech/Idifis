import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('edificeDesktop', {
  isElectron: true,
  openWhatsApp: (url: string) => ipcRenderer.invoke('edifice:openWhatsApp', url),
  discoverServers: () => ipcRenderer.invoke('edifice:discoverServers'),
  chooseBackupDir: () => ipcRenderer.invoke('edifice:chooseBackupDir'),
  setMode: (cfg: { mode: 'director' | 'observer'; serverUrl?: string }) =>
    ipcRenderer.invoke('edifice:setMode', cfg),
  printPage: () => ipcRenderer.invoke('edifice:printPage'),
  previewPdf: () => ipcRenderer.invoke('edifice:previewPdf'),
  savePdf: () => ipcRenderer.invoke('edifice:savePdf'),
});
