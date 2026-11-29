const fs = require('fs');
const path = require('path');

const winPath = 'C:\\Users\\antho\\AppData\\Roaming\\Nelogica\\ToroTrader\\database\\temp\\WINZ26_F_0_1_1_1_0_0_2026.min';
const wdoPath = 'C:\\Users\\antho\\AppData\\Roaming\\Nelogica\\ToroTrader\\database\\assets\\WDOZ26_F_0\\WDOZ26_F_0_1_1_1_1_0_2026.min';

console.log('Inspecting WIN min file:', winPath);
if (fs.existsSync(winPath)) {
  const buf = fs.readFileSync(winPath);
  console.log('WIN File size:', buf.length, 'bytes');
  console.log('WIN First 64 bytes (hex):', buf.slice(0, 64).toString('hex'));
} else {
  console.log('WIN file does not exist');
}

console.log('\nInspecting WDO min file:', wdoPath);
if (fs.existsSync(wdoPath)) {
  const buf = fs.readFileSync(wdoPath);
  console.log('WDO File size:', buf.length, 'bytes');
  console.log('WDO First 64 bytes (hex):', buf.slice(0, 64).toString('hex'));
} else {
  console.log('WDO file does not exist');
}
