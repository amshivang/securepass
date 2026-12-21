/**
 * Shared Electron main-process sender verification helper.
 */

const { pathToFileURL } = require('url');

function isTrustedFrame(event, targetWindow, expectedFilePath) {
  return Boolean(
    event &&
    targetWindow &&
    !targetWindow.isDestroyed() &&
    event.sender === targetWindow.webContents &&
    event.senderFrame === targetWindow.webContents.mainFrame &&
    event.senderFrame.url === pathToFileURL(expectedFilePath).href
  );
}

module.exports = { isTrustedFrame };
