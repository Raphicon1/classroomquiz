const { app, BrowserWindow, shell } = require('electron');
const path = require('path');
const { startServer } = require('./server');

let mainWindow;
let serverInstance;

function createWindow(serverUrl) {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 1000,
    minHeight: 700,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    },
    title: 'Classroom Quiz & Poll App'
  });

  mainWindow.loadURL(serverUrl);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  const { url, server } = await startServer(0);
  serverInstance = server;
  console.log(`Server running at ${url}`);
  createWindow(url + '/teacher.html');

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(url + '/teacher.html');
  });
});

app.on('window-all-closed', () => {
  if (serverInstance) {
    serverInstance.close(() => {
      if (process.platform !== 'darwin') app.quit();
    });
  } else if (process.platform !== 'darwin') {
    app.quit();
  }
});
