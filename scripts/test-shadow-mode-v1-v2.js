const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { ShadowModeObserver } = require('../core/shadow-mode-observer');

function run() {
  let passed = 0;
  const total = 6;

  // 1. V1 permanece idêntico com Shadow Mode ligado e desligado
  {
    const obs = new ShadowModeObserver();
    const v1Hyp = { status: 'BLOQUEADA', direction: 'COMPRA', technicalConfluenceScore: 60 };
    const snap = { ativo: 'WIN', currentPrice: 167355, platformIndicators: { ema9: 167219, ema21: 167379, vwap: 167566 } };
    process.env.DECISION_ENGINE_MODE = 'shadow';
    const rOn = obs.observe(snap, v1Hyp);
    assert.ok(rOn !== null);
    assert.strictEqual(v1Hyp.status, 'BLOQUEADA');
    process.env.DECISION_ENGINE_MODE = 'off';
    const rOff = obs.observe(snap, v1Hyp);
    assert.strictEqual(rOff, null);
    delete process.env.DECISION_ENGINE_MODE;
    passed++;
  }

  // 2. Exceção no V2 não afeta V1
  {
    const brokenV2 = { config: { shadowMode: true }, evaluate: () => { throw new Error('BOOM_V2'); } };
    const obs = new ShadowModeObserver(brokenV2);
    const res = obs.observe({ currentPrice: 167000 }, { status: 'APROVADA', direction: 'COMPRA' });
    assert.strictEqual(res, null);
    assert.strictEqual(obs.session.engineFailures, 1);
    passed++;
  }

  // 3. Mesmo snapshot recebido e classificador de divergência
  {
    const obs = new ShadowModeObserver();
    assert.strictEqual(obs.classifyDivergence('BUY', 'BUY'), 'V1_BUY_V2_BUY');
    assert.strictEqual(obs.classifyDivergence('BUY', 'NO_TRADE'), 'V1_TRADE_V2_BLOCK');
    assert.strictEqual(obs.classifyDivergence('NO_TRADE', 'SELL'), 'V1_BLOCK_V2_TRADE');
    assert.strictEqual(obs.classifyDivergence('BUY', 'SELL'), 'V1_BUY_V2_SELL');
    passed++;
  }

  // 4. Persistência do log estruturado
  {
    const obs = new ShadowModeObserver();
    obs.persist();
    const logPath = path.join(__dirname, '..', 'data', 'shadow-mode-v1-v2.json');
    assert.ok(fs.existsSync(logPath));
    passed++;
  }

  // 5. V2 nunca habilitado como executor por padrão
  {
    const { DecisionEngineV2 } = require('../core/decision-engine-v2');
    const v2 = new DecisionEngineV2();
    assert.strictEqual(v2.isEnabled(), false);
    passed++;
  }

  // 6. Configuração inválida falha em modo seguro
  {
    const obs = new ShadowModeObserver(null);
    const res = obs.observe({ currentPrice: 167000 }, { status: 'APROVADA' });
    assert.strictEqual(res, null);
    passed++;
  }

  console.log(`SHADOW MODE V1/V2 TESTS: ${passed}/${total} PASS (100.0%)`);
}

run();
