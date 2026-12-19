'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const unsafe = () => Error('模型安装目录或锁文件不安全，请检查扩展存储目录和权限。');
const busy = () => Error('另一个窗口正在安装 Ollama 或模型，请稍后重试。');

function checkDirectory(stat) {
  if (!stat.isDirectory() || (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o022)))) {
    throw unsafe();
  }
}

// A valid lock is always a nonempty directory containing exactly one unique
// owner marker. Never recursively remove a shared path or delete a new owner
// that won a race against stale-lock recovery.
async function release(dir, owner) {
  try {
    checkDirectory(await fs.lstat(dir));
    if (owner) await fs.rmdir(path.join(dir, owner));
    await fs.rmdir(dir);
  } catch (error) {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
  }
}

async function recover(dir) {
  let entries;
  try {
    checkDirectory(await fs.lstat(dir));
    entries = await fs.readdir(dir, {withFileTypes:true});
  } catch (error) {
    if (error.code === 'ENOENT') return; // Just released.
    throw error;
  }
  if (!entries.length) return release(dir); // Process exited during cleanup.
  const [marker] = entries;
  const match = /^([1-9]\d{0,9})-([a-f0-9-]{36})$/.exec(marker.name);
  if (entries.length !== 1 || !marker.isDirectory() || !match || +match[1] > 0x7fffffff) throw unsafe();
  try {
    // Signal zero only checks whether the owner still exists.
    process.kill(Number(match[1]), 0);
  } catch (error) {
    if (error.code === 'ESRCH') return release(dir, marker.name);
    // Permission errors and unknown process states cannot prove a stale lock.
  }
  throw busy();
}

async function withLock(storage, signal, task) {
  signal?.throwIfAborted();
  if (typeof storage !== 'string' || !path.isAbsolute(storage)) throw unsafe();
  storage = path.resolve(storage);
  await fs.mkdir(storage, {recursive:true, mode:0o700});
  checkDirectory(await fs.lstat(storage));
  const root = await fs.realpath(storage);
  const lock = path.join(root, '.ollama-install.lock');
  const owner = process.pid + '-' + randomUUID();
  const stage = lock + '-' + owner;
  await fs.mkdir(stage, {mode:0o700});
  let staged = false, held = false;
  try {
    // Publish the PID and claim the lock in one atomic rename. A rename
    // cannot replace a competing nonempty lock on POSIX or Windows.
    await fs.mkdir(path.join(stage, owner), {mode:0o700});
    staged = true;
    for (let i = 0; i < 4; i++) {
      signal?.throwIfAborted();
      try {
        await fs.rename(stage, lock);
        held = true;
        break;
      } catch (error) {
        if (!['EEXIST','ENOTEMPTY','EPERM','EACCES','ENOTDIR'].includes(error.code)) throw error;
        await recover(lock);
      }
    }
    if (!held) throw busy();
    signal?.throwIfAborted();
    return await task();
  } finally {
    await release(held ? lock : stage, staged ? owner : undefined);
  }
}

module.exports = {withLock};
