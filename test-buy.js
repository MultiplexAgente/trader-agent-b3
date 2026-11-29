const win32Bridge = require('./core/win32-bridge');

async function main() {
  console.log('--- TESTE DE EXECUÇÃO DE COMPRA A MERCADO (WIN) ---');
  try {
    const res = await win32Bridge.buyMarket(1, 'WIN');
    console.log('RESPOSTA DE COMPRA:', JSON.stringify(res, null, 2));
  } catch (err) {
    console.error('ERRO AO EXECUTAR COMPRA:', err);
  }
}

main();
