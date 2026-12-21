/**
 * SecurePass Atomic File Persistence Helper
 * Writes files via an exclusive temporary sibling file, fsync, atomic rename,
 * and restrictive 0o600 permissions to defend against partial writes and symlink attacks.
 */

const fs = require('fs');
const path = require('path');

function writeAtomicFile(filePath, contents) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const tmpFile = `${filePath}.tmp`;
  let fileHandle;
  try {
    if (fs.existsSync(tmpFile)) {
      const temporaryStat = fs.lstatSync(tmpFile);
      if (!temporaryStat.isFile()) throw new Error('Unsafe temporary file.');
      fs.unlinkSync(tmpFile);
    }
    // Exclusive creation prevents following an existing temporary-file symlink.
    fileHandle = fs.openSync(tmpFile, 'wx', 0o600);
    fs.writeFileSync(fileHandle, contents, 'utf8');
    fs.fsyncSync(fileHandle);
    fs.closeSync(fileHandle);
    fileHandle = null;
    fs.renameSync(tmpFile, filePath);
    fs.chmodSync(filePath, 0o600);
  } catch (error) {
    const created = fileHandle !== undefined;
    if (fileHandle !== undefined && fileHandle !== null) fs.closeSync(fileHandle);
    try {
      if (created && fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch (_cleanupError) {
      // Preserve the original write error.
    }
    throw error;
  }
}

module.exports = { writeAtomicFile };
