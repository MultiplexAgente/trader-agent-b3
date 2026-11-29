const fs = require('fs');

const wdoPath = 'C:\\Users\\antho\\AppData\\Roaming\\Nelogica\\ToroTrader\\database\\assets\\WDOZ26_F_0\\WDOZ26_F_0_1_1_1_1_0_2026.min';
const buf = fs.readFileSync(wdoPath);

console.log('WDO Total bytes:', buf.length);
console.log('WDO Candles count (length / 128):', buf.length / 128);

for (let i = 0; i < 3; i++) {
  const offset = i * 128;
  const rawDate = buf.readDoubleLE(offset);
  const jsDate = new Date((rawDate - 25569) * 86400 * 1000);
  
  const open = buf.readDoubleLE(offset + 16);
  const high = buf.readDoubleLE(offset + 24);
  const low = buf.readDoubleLE(offset + 32);
  const close = buf.readDoubleLE(offset + 40);
  const volume = buf.readDoubleLE(offset + 48);
  const trades = buf.readBigInt64LE(offset + 56);

  const buyerVol = buf.readDoubleLE(offset + 64 + 8);
  const sellerVol = buf.readDoubleLE(offset + 64 + 16);

  console.log(`\nWDO Candle ${i}:`);
  console.log('  Date:', jsDate.toISOString());
  console.log(`  Open: ${open}, High: ${high}, Low: ${low}, Close: ${close}`);
  console.log(`  Volume: ${volume}, Trades: ${trades.toString()}`);
  console.log(`  BuyerVol: ${buyerVol}, SellerVol: ${sellerVol}, Sum: ${buyerVol + sellerVol}`);
}
