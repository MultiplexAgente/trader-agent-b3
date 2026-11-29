const bridge = require('../core/win32-bridge');

async function test() {
  console.log('Testing Win32 Bridge connection to Toro Trader...');
  const res = await bridge.scan();
  console.log('Connected:', res.connected);
  if (res.layout) {
    console.log('Window Title:', res.layout.Title);
    console.log('Main Handle:', res.layout.MainHandle);
    console.log('Panel Handle:', res.layout.PanelHandle);
    console.log('Buy (C Mercado):', res.layout.BuyBtnX, res.layout.BuyBtnY);
    console.log('Sell (V Mercado):', res.layout.SellBtnX, res.layout.SellBtnY);
    console.log('Zerar:', res.layout.ZerarBtnX, res.layout.ZerarBtnY);
  }
}

test().catch(console.error);
