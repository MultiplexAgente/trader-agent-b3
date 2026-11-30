const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('C:/Users/antho/AppData/Roaming/Antigravity IDE/User/globalStorage/state.vscdb', { readOnly: true });

const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
console.log('Tables:', tables);

const rows = db.prepare("SELECT key, length(value) as len, typeof(value) as t FROM ItemTable WHERE key LIKE '%workspace%' OR key LIKE '%sidebar%' OR key LIKE '%recent%'").all();
console.log('Matching rows:', rows);

for (const r of rows) {
  const row = db.prepare("SELECT key, value FROM ItemTable WHERE key = ?").get(r.key);
  console.log('KEY:', r.key);
  if (Buffer.isBuffer(row.value)) {
    console.log('  Buffer:', row.value.length, 'bytes');
  } else {
    console.log('  String:', typeof row.value === 'string' ? row.value.substring(0, 150) : row.value);
  }
}

db.close();
