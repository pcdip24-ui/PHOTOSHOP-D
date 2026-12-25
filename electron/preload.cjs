const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('photoshopDDesktop', {
  platform: process.platform,
  isDesktopApp: true,
});
