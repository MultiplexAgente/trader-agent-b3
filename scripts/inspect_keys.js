const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('C:/Users/antho/AppData/Roaming/Antigravity IDE/User/globalStorage/state.vscdb', { readOnly: true });

const recents = db.prepare("SELECT value FROM ItemTable WHERE key = 'history.recentlyOpenedPathsList'").get();
console.log('--- RECENT OPENED PATHS ---');
console.log(JSON.stringify(JSON.parse(recents.value), null, 2));

const sidebar = db.prepare("SELECT value FROM ItemTable WHERE key = 'antigravityUnifiedStateSync.sidebarWorkspaces'").get();
console.log('--- SIDEBAR WORKSPACES RAW ---');
console.log(sidebar.value);

db.close();
