'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('eva', {
  getState: () => ipcRenderer.invoke('app:state'),
  toggle: () => ipcRenderer.invoke('vpn:toggle'),
  connect: () => ipcRenderer.invoke('vpn:connect'),
  disconnect: () => ipcRenderer.invoke('vpn:disconnect'),
  reapply: () => ipcRenderer.invoke('vpn:reapply'),
  relaunchAdmin: () => ipcRenderer.invoke('app:relaunchAdmin'),

  addKey: (text) => ipcRenderer.invoke('keys:add', text),
  selectKey: (id) => ipcRenderer.invoke('keys:select', id),
  removeKey: (id) => ipcRenderer.invoke('keys:remove', id),
  copyKey: (id) => ipcRenderer.invoke('keys:copy', id),
  pingKeys: () => ipcRenderer.invoke('keys:pings'),
  setKeyColor: (id, hex) => ipcRenderer.invoke('keys:color', id, hex),

  updateSubs: (id) => ipcRenderer.invoke('subs:update', id),
  removeSub: (id) => ipcRenderer.invoke('subs:remove', id),

  siteLogin: (email, password, code) => ipcRenderer.invoke('site:login', email, password, code),
  siteLogout: () => ipcRenderer.invoke('site:logout'),
  siteRefresh: () => ipcRenderer.invoke('site:refresh'),
  siteImport: () => ipcRenderer.invoke('site:import'),
  siteLinkStart: () => ipcRenderer.invoke('site:linkStart'),
  siteSupport: (text) => ipcRenderer.invoke('site:support', text),
  siteLinkCancel: () => ipcRenderer.invoke('site:linkCancel'),

  cleanRoblox: () => ipcRenderer.invoke('roblox:clean'),
  setSetting: (key, value) => ipcRenderer.invoke('settings:set', key, value),
  repairNetwork: (deep) => ipcRenderer.invoke('net:repair', deep),
  releaseGuards: () => ipcRenderer.invoke('net:release'),
  logs: () => ipcRenderer.invoke('core:logs'),
  openLogs: () => ipcRenderer.invoke('logs:open'),
  selfTest: () => ipcRenderer.invoke('net:selftest'),

  openExternal: (url) => ipcRenderer.invoke('shell:open', url),
  copy: (text) => ipcRenderer.invoke('clipboard:write', text),
  paste: () => ipcRenderer.invoke('clipboard:read'),

  splitPick: () => ipcRenderer.invoke('split:pick'),
  splitAdd: (text) => ipcRenderer.invoke('split:add', text),
  splitRemove: (name) => ipcRenderer.invoke('split:remove', name),
  domainPreview: (text) => ipcRenderer.invoke('domains:preview', text),
  domainSave: (rule) => ipcRenderer.invoke('domains:save', rule),
  domainToggle: (id, enabled) => ipcRenderer.invoke('domains:toggle', id, enabled),
  domainRemove: (id) => ipcRenderer.invoke('domains:remove', id),

  updateState: () => ipcRenderer.invoke('update:state'),
  updateCheck: () => ipcRenderer.invoke('update:check'),
  updateDownload: () => ipcRenderer.invoke('update:download'),
  updateCancel: () => ipcRenderer.invoke('update:cancel'),
  updateInstall: () => ipcRenderer.invoke('update:install'),
  updateSeen: () => ipcRenderer.invoke('update:seen'),

  minimize: () => ipcRenderer.invoke('window:minimize'),
  close: () => ipcRenderer.invoke('window:close'),
  quit: () => ipcRenderer.invoke('app:quit'),

  on: (channel, cb) => {
    const allowed = ['state', 'stats', 'log', 'toast', 'ping', 'selftest', 'update', 'site-link'];
    if (!allowed.includes(channel)) return () => {};
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  }
});
