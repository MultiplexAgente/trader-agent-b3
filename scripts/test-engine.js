const engine = require('../core/engine');

async function test() {
  console.log('Testing TradingEngine initialization...');
  const initOk = await engine.initialize();
  console.log('Initialized:', initOk);

  console.log('Testing 1 execution tick...');
  await engine.executeTick();
  const state = engine.getState();
  console.log('Engine state:', {
    ativo: state.ativo,
    mode: state.mode,
    price: state.currentPrice,
    decision: state.lastEvaluation?.decision,
    probability: state.lastEvaluation?.probability,
    win32Connected: state.win32Status.connected
  });
}

test().catch(console.error);
