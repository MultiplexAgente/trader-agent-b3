const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const vscdbPath = 'C:/Users/antho/AppData/Roaming/Antigravity IDE/User/globalStorage/state.vscdb';
const storageJsonPath = 'C:/Users/antho/AppData/Roaming/Antigravity IDE/User/globalStorage/storage.json';
const targetUri = 'file:///d%3A/Desenvolvimento/Projetos/trader-agent-b3';

// 1. Backups
fs.copyFileSync(vscdbPath, vscdbPath + '.bak_agent_' + Date.now());
fs.copyFileSync(storageJsonPath, storageJsonPath + '.bak_agent_' + Date.now());
console.log('Backups created successfully.');

// 2. Build protobuf entry for trader-agent-b3
function buildEntry(uri, orderVal) {
  const uriBuf = Buffer.from(uri, 'utf-8');
  const orderVarint = Buffer.from([orderVal, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01]);
  const subMsg = Buffer.concat([Buffer.from([0x10, 0x01, 0x18]), orderVarint]);
  
  const innerBuf = Buffer.concat([
    Buffer.from([0x22, uriBuf.length]),
    uriBuf,
    Buffer.from([0x2a, subMsg.length]),
    subMsg
  ]);
  
  const innerB64 = innerBuf.toString('base64');
  const innerB64Buf = Buffer.from(innerB64, 'utf-8');
  
  function encodeVarint(n) {
    if (n < 128) return Buffer.from([n]);
    return Buffer.from([(n & 0x7f) | 0x80, n >> 7]);
  }
  
  const field2SubMsg = Buffer.concat([
    Buffer.from([0x0a]), encodeVarint(innerB64Buf.length), innerB64Buf
  ]);
  
  const itemPayload = Buffer.concat([
    Buffer.from([0x0a]), encodeVarint(uriBuf.length), uriBuf,
    Buffer.from([0x12]), encodeVarint(field2SubMsg.length), field2SubMsg
  ]);
  
  const entry = Buffer.concat([
    Buffer.from([0x0a]), encodeVarint(itemPayload.length), itemPayload
  ]);
  
  return entry;
}

// 3. Connect to SQLite DB
const db = new DatabaseSync(vscdbPath);

// A. Update antigravityUnifiedStateSync.sidebarWorkspaces
const sidebarRow = db.prepare("SELECT value FROM ItemTable WHERE key = 'antigravityUnifiedStateSync.sidebarWorkspaces'").get();
if (sidebarRow && sidebarRow.value) {
  const rawBuf = Buffer.from(sidebarRow.value, 'base64');
  const str = rawBuf.toString('utf-8');
  if (!str.includes('trader-agent-b3')) {
    const newEntry = buildEntry(targetUri, 0xf8);
    const combinedBuf = Buffer.concat([rawBuf, newEntry]);
    const newB64 = combinedBuf.toString('base64');
    db.prepare("UPDATE ItemTable SET value = ? WHERE key = 'antigravityUnifiedStateSync.sidebarWorkspaces'").run(newB64);
    console.log('antigravityUnifiedStateSync.sidebarWorkspaces updated!');
  } else {
    console.log('trader-agent-b3 already in sidebarWorkspaces.');
  }
}

// B. Update history.recentlyOpenedPathsList
const recentsRow = db.prepare("SELECT value FROM ItemTable WHERE key = 'history.recentlyOpenedPathsList'").get();
if (recentsRow && recentsRow.value) {
  const recents = JSON.parse(recentsRow.value);
  const exists = recents.entries.some(e => e.folderUri === targetUri);
  if (!exists) {
    recents.entries.unshift({ folderUri: targetUri });
    db.prepare("UPDATE ItemTable SET value = ? WHERE key = 'history.recentlyOpenedPathsList'").run(JSON.stringify(recents));
    console.log('history.recentlyOpenedPathsList updated!');
  } else {
    console.log('trader-agent-b3 already in recentlyOpenedPathsList.');
  }
}

db.close();
console.log('Database updated and closed.');

// 4. Update storage.json
const storageData = JSON.parse(fs.readFileSync(storageJsonPath, 'utf8'));
if (storageData.profileAssociations && storageData.profileAssociations.workspaces) {
  storageData.profileAssociations.workspaces[targetUri] = '__default__profile__';
  fs.writeFileSync(storageJsonPath, JSON.stringify(storageData, null, 4), 'utf8');
  console.log('storage.json updated!');
}
