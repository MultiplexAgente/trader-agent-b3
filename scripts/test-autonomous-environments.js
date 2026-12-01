/**
 * test-autonomous-environments.js
 * Bateria Automatizada de Integração e Execução:
 * - Seletor centralizado SIMULATION / REAL (exclusivo do usuário, sem mutação automática)
 * - Isolamento absoluto entre REPLAY histórico e execução operacional na plataforma
 * - Feed ao vivo validado (WIN e WDO, candles em formação vs fechados, rejeição de saltos de OCR)
 * - Fluxo completo equivalente de despacho e confirmação em SIMULATION e REAL
 * - Bloqueio de divergência de conta (SIMULATION selecionado vs REAL na tela e vice-versa)
 * - Idempotência (bloqueio de ordem duplicada em 5s), reconciliação de posição e escala 1..100c
 * - Preservação integral da interface (zero alterações em public/*)
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');

const { EnvironmentManager } = require('../core/environment-manager');
const { LiveMarketFeed } = require('../core/live-market-feed');
const { ExecutionRouter } = require('../core/execution-router');
const { InstitutionalOmsEms } = require('../core/institutional-oms-ems');
const safetyWatchdog = require('../core/safety-watchdog');
const strategyManager = require('../core/strategy-manager');
const riskManager = require('../core/risk-manager');
const engine = require('../core/engine');

let passed = 0;
let total = 0;

async function runTest(name, fn) {
  total++;
  try {
    await fn();
    console.log(`  [PASS] Teste ${total}: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] Teste ${total}: ${name}`);
    console.error(`         Erro: ${err.message}`);
  }
}

(async () => {
  console.log('================================================================');
  console.log(' TESTES DE INTEGRAÇÃO: AUTONOMIA SIMULATION & REAL (BACKEND)');
  console.log('================================================================\n');

  const tmpConfig = path.join(os.tmpdir(), `toro-env-test-${Date.now()}.json`);

  // 1. Seletor centralizado SIMULATION e REAL controlado exclusivamente pelo usuário
  await runTest('Seletor de ambiente aceita SIMULATION e REAL apenas do USUARIO e nunca altera sozinho', () => {
    const env = new EnvironmentManager(tmpConfig);
    const rSim = env.setEnvironment('SIMULATION', 'USUARIO');
    assert.strictEqual(rSim.success, true);
    assert.strictEqual(env.getSelectedEnvironment(), 'SIMULATION');

    // Tentativa de mutação automática pelo sistema deve ser rejeitada
    const rAuto = env.setEnvironment('REAL', 'SISTEMA_AUTOMATICO');
    assert.strictEqual(rAuto.success, false);
    assert.strictEqual(env.getSelectedEnvironment(), 'SIMULATION');

    // Troca explícita pelo usuário para REAL
    const rReal = env.setEnvironment('REAL', 'USUARIO');
    assert.strictEqual(rReal.success, true);
    assert.strictEqual(env.getSelectedEnvironment(), 'REAL');
  });

  // 2. Validação de integridade da conta na plataforma (SIMULATION vs REAL vs INDETERMINADO)
  await runTest('Validação de conta detecta SIMULATION, REAL e divergência sem alterar seleção do usuário', () => {
    const env = new EnvironmentManager(tmpConfig);
    env.setEnvironment('SIMULATION', 'USUARIO');

    const simSnap = {
      success: true,
      rawLinesCount: 75,
      rawText: 'WINZ26 5Min\nS Sim 103042061 - Ant\nFch 171.054',
      marketData: { candle: { close: 171054 } },
      platformState: { asset: 'WINZ26', isSimulator: true }
    };
    const v1 = env.validate(simSnap);
    assert.strictEqual(v1.status, 'CONFIRMADO');
    assert.strictEqual(v1.canExecute, true);

    // Usuário seleciona REAL: com trava de dev ativa bloqueia; ao liberar trava em teste isolado valida divergência/confirmação
    env.setEnvironment('REAL', 'USUARIO');
    const vDevLock = env.validate(simSnap);
    assert.strictEqual(vDevLock.canExecute, false);
    assert.strictEqual(vDevLock.status, 'CONTA_REAL_DESABILITADA_EM_DEV');

    env.setRealAccountDevLock(false, 'USUARIO');
    const v2 = env.validate(simSnap);
    assert.strictEqual(v2.status, 'DIVERGENTE');
    assert.strictEqual(v2.canExecute, false);
    assert.strictEqual(env.getSelectedEnvironment(), 'REAL');

    // Plataforma alterada para Conta Real com OCR íntegro -> CONFIRMADO em REAL
    const realSnap = {
      success: true,
      rawLinesCount: 68,
      rawText: 'WINZ26 5Min\n103042061 - Conta Real\nAbr 171.100 Máx 171.300 Mín 170.900 Fch 171.200',
      marketData: { candle: { close: 171200 } },
      platformState: { asset: 'WINZ26', isSimulator: false, isReplay: false }
    };
    const v3 = env.validate(realSnap);
    assert.strictEqual(v3.status, 'CONFIRMADO');
    assert.strictEqual(v3.canExecute, true);
  });

  // 3. Feed ao vivo: agregação WIN e WDO, candle intrabar vs fechado e filtro de spike OCR
  await runTest('LiveMarketFeed processa WIN e WDO, marca candles fechados vs intrabar e rejeita saltos de OCR', async () => {
    let fakeNow = 1700000000000;
    const queue = [
      { success: true, latencyMs: 420, platformState: { asset: 'WINZ26' }, marketData: { candle: { open: 171000, high: 171050, low: 170980, close: 171020 }, financialVolume: 5000000, cumulativeDeltaNumeric: 1200 } },
      { success: true, latencyMs: 410, platformState: { asset: 'WINZ26' }, marketData: { candle: { open: 171000, high: 171080, low: 170980, close: 171075 }, financialVolume: 7500000, cumulativeDeltaNumeric: 2400 } },
      // Salto absurdo de +20% (erro de OCR) -> deve ser rejeitado
      { success: true, latencyMs: 390, platformState: { asset: 'WINZ26' }, marketData: { candle: { open: 171000, high: 210000, low: 170980, close: 205000 }, financialVolume: 7500000, cumulativeDeltaNumeric: 2400 } },
      // Próximo minuto -> fecha candle anterior e abre novo candle intrabar
      { success: true, latencyMs: 405, platformState: { asset: 'WINZ26' }, marketData: { candle: { open: 171080, high: 171120, low: 171060, close: 171110 }, financialVolume: 3000000, cumulativeDeltaNumeric: 3100 } },
      // WDO
      { success: true, latencyMs: 400, platformState: { asset: 'WDOZ26' }, marketData: { candle: { open: 5810, high: 5815, low: 5808, close: 5812.5 }, financialVolume: 2000000, cumulativeDeltaNumeric: -400 } }
    ];
    const feed = new LiveMarketFeed({
      extractor: async () => queue.shift(),
      now: () => fakeNow
    });

    const p1 = await feed.poll();
    assert.strictEqual(p1.valid, true);
    fakeNow += 15000;
    const p2 = await feed.poll();
    assert.strictEqual(p2.valid, true);
    fakeNow += 10000;
    const pSpike = await feed.poll();
    assert.strictEqual(pSpike.valid, false);

    fakeNow += 60000; // avança 1 minuto
    const p3 = await feed.poll();
    assert.strictEqual(p3.valid, true);

    const winCandles = feed.getCandles('WIN');
    assert.strictEqual(winCandles.length, 2);
    assert.strictEqual(winCandles[0].isClosed, true);
    assert.strictEqual(winCandles[0].high, 171075);
    assert.strictEqual(winCandles[1].isClosed, false);

    const pWdo = await feed.poll();
    assert.strictEqual(pWdo.valid, true);
    assert.strictEqual(pWdo.asset, 'WDO');
    assert.strictEqual(feed.getCandles('WDO').length, 1);
  });

  // 4. Isolamento estrito do REPLAY histórico (nunca envia ordens à plataforma)
  await runTest('ExecutionRouter e StrategyManager bloqueiam 100% envio à plataforma em HISTORICAL_REPLAY', async () => {
    let bridgeCalls = 0;
    const mockBridge = {
      buyMarket: async () => { bridgeCalls++; return { result: { success: true } }; },
      sellMarket: async () => { bridgeCalls++; return { result: { success: true } }; }
    };
    const env = new EnvironmentManager(tmpConfig);
    env.setEnvironment('SIMULATION', 'USUARIO');
    const feed = new LiveMarketFeed({ extractor: async () => ({ success: false }) });
    const router = new ExecutionRouter({ bridge: mockBridge, feed, environment: env, watchdog: safetyWatchdog, oms: new InstitutionalOmsEms({ disablePersistence: true }), confirmDelayMs: 0, disablePersistence: true });

    const r = await router.dispatch({
      signal: { ativo: 'WIN', side: 'BUY', price: 171000, strategyId: 'VWAP_PULLBACK' },
      dataSource: 'HISTORICAL_REPLAY'
    });
    assert.strictEqual(r.dispatched, false);
    assert.strictEqual(r.status, 'REPLAY_ISOLADO');
    assert.strictEqual(bridgeCalls, 0);
  });

  // 5. Fluxo completo de execução automática e confirmação no ambiente SIMULATION
  await runTest('Fluxo completo em SIMULATION envia ordem automaticamente e confirma posição na plataforma', async () => {
    safetyWatchdog.resetDailyMetrics();
    const env = new EnvironmentManager(tmpConfig);
    env.setEnvironment('SIMULATION', 'USUARIO');
    env.setApprovedContracts(1, 'USUARIO');

    let orderSent = null;
    let pollStep = 0;
    const feed = new LiveMarketFeed({
      extractor: async () => {
        pollStep++;
        return {
          success: true,
          latencyMs: 350,
          rawLinesCount: 70,
          rawText: pollStep >= 2 ? 'WINZ26\nSim 103042061\n1 C\nFch 171.100' : 'WINZ26\nSim 103042061\nFch 171.100',
          platformState: { asset: 'WINZ26', isSimulator: true, hasOpenPosition: pollStep >= 2, openPositionQty: pollStep >= 2 ? 1 : 0, openPositionSide: pollStep >= 2 ? 'BUY' : null },
          marketData: { candle: { open: 171050, high: 171120, low: 171040, close: 171100 }, financialVolume: 1000000, cumulativeDeltaNumeric: 5000 }
        };
      }
    });
    await feed.poll(); // Alimenta feed fresco antes do despacho

    const mockBridge = {
      buyMarket: async (qty, ativo) => { orderSent = { qty, ativo, side: 'BUY' }; return { result: { success: true } }; },
      sellMarket: async () => ({ result: { success: true } })
    };
    const router = new ExecutionRouter({ bridge: mockBridge, feed, environment: env, watchdog: safetyWatchdog, oms: new InstitutionalOmsEms({ disablePersistence: true }), confirmDelayMs: 0, disablePersistence: true });

    const exec = await router.dispatch({
      signal: { ativo: 'WIN', side: 'BUY', price: 171100, strategyId: 'VWAP_PULLBACK' },
      dataSource: 'LIVE_FEED'
    });
    assert.strictEqual(exec.dispatched, true);
    assert.strictEqual(exec.selectedEnvironment, 'SIMULATION');
    assert.strictEqual(exec.executionConfirmed, true);
    assert.deepStrictEqual(orderSent, { qty: 1, ativo: 'WIN', side: 'BUY' });
  });

  // 6. Fluxo completo equivalente de execução automática e confirmação no ambiente REAL
  await runTest('Fluxo completo em REAL opera com a mesma autonomia quando conta REAL está ativa na plataforma', async () => {
    safetyWatchdog.resetDailyMetrics();
    const env = new EnvironmentManager(tmpConfig);
    env.setRealAccountDevLock(false, 'USUARIO');
    env.setEnvironment('REAL', 'USUARIO');
    env.setApprovedContracts(2, 'USUARIO');

    let orderSent = null;
    let pollStep = 0;
    const feed = new LiveMarketFeed({
      extractor: async () => {
        pollStep++;
        return {
          success: true,
          latencyMs: 320,
          rawLinesCount: 72,
          rawText: pollStep >= 2 ? 'WINZ26 5Min\nConta Real\n2 V\nFch 171.000' : 'WINZ26 5Min\nConta Real\nFch 171.000',
          platformState: { asset: 'WINZ26', isSimulator: false, isReplay: false, hasOpenPosition: pollStep >= 2, openPositionQty: pollStep >= 2 ? 2 : 0, openPositionSide: pollStep >= 2 ? 'SELL' : null },
          marketData: { candle: { open: 171050, high: 171060, low: 170980, close: 171000 }, financialVolume: 2000000, cumulativeDeltaNumeric: -6000 }
        };
      }
    });
    await feed.poll();

    const mockBridge = {
      buyMarket: async () => ({ result: { success: true } }),
      sellMarket: async (qty, ativo) => { orderSent = { qty, ativo, side: 'SELL' }; return { result: { success: true } }; }
    };
    const router = new ExecutionRouter({ bridge: mockBridge, feed, environment: env, watchdog: safetyWatchdog, oms: new InstitutionalOmsEms({ disablePersistence: true }), confirmDelayMs: 0, disablePersistence: true });

    const exec = await router.dispatch({
      signal: { ativo: 'WIN', side: 'SELL', price: 171000, strategyId: 'BREAKOUT_5M' },
      dataSource: 'LIVE_FEED'
    });
    assert.strictEqual(exec.dispatched, true);
    assert.strictEqual(exec.selectedEnvironment, 'REAL');
    assert.strictEqual(exec.contracts, 2);
    assert.strictEqual(exec.executionConfirmed, true);
    assert.deepStrictEqual(orderSent, { qty: 2, ativo: 'WIN', side: 'SELL' });

    // Ordem duplicada imediata (< 5s) deve ser bloqueada por idempotência
    const dup = await router.dispatch({
      signal: { ativo: 'WIN', side: 'SELL', price: 171005, strategyId: 'BREAKOUT_5M' },
      dataSource: 'LIVE_FEED'
    });
    assert.strictEqual(dup.dispatched, false);
    assert.strictEqual(dup.status, 'BLOQUEIO_WATCHDOG');
  });

  // 7. Engine nunca carrega candles históricos em SIMULATION ou LIVE
  await runTest('Engine nunca usa candles históricos em SIMULATION ou LIVE (só candles do feed ao vivo)', () => {
    const onlyLive = (arr) => arr.every(c => c.source === 'LIVE_FEED_TORO_OCR');
    engine.setMode('SIMULATION', 'USUARIO');
    assert.strictEqual(engine.dataSource, 'LIVE_FEED');
    assert.ok(onlyLive(engine.simulatedCandles), 'SIMULATION contém candle que não é do feed ao vivo');

    engine.setMode('LIVE', 'USUARIO');
    assert.strictEqual(engine.dataSource, 'LIVE_FEED');
    assert.ok(onlyLive(engine.simulatedCandles), 'LIVE contém candle que não é do feed ao vivo');

    // Restaura SIMULATION para corresponder ao Simulador aberto no Toro
    engine.setMode('SIMULATION', 'USUARIO');
    engine.setContracts(1);
  });

  // 8. Verificação de integridade de escopo: ZERO alterações em public/*
  await runTest('Interface preservada integralmente (zero modificações em public/*)', () => {
    const diffPublic = execSync('git status --porcelain public', { cwd: path.join(__dirname, '..') }).toString().trim();
    assert.strictEqual(diffPublic, '', `Arquivos de interface foram alterados indevidamente: ${diffPublic}`);
  });

  // 9. Prova ponta a ponta no cold-start ao vivo (1ª barra!): DecisionEngine + StrategyManager aprovam e disparam ordem real
  await runTest('Cold-start ao vivo (1 candle): NÃO dispara entrada (sem perfil de volume não há sinal calibrado)', async () => {
    safetyWatchdog.resetDailyMetrics();
    riskManager.currentPosition = null;
    riskManager.lastTradeTime = 0;
    strategyManager.activePositions.WIN = null;

    const decisionEngine = require('../core/decision-engine');
    const liveIndicators = {
      vwap: 171000,
      ema9: 171180,
      ema21: 171020,
      atrUpper: 171300,
      atrLower: 170700,
      rsi: 61.5,
      ravi: 0.28,
      cumulativeDeltaNumeric: 18500
    };
    const oneLiveCandle = [{
      minuteStart: Date.now(),
      time: '2026-11-30T09:35:00.000Z',
      timestamp: Date.now(),
      open: 171100,
      high: 171260,
      low: 171090,
      close: 171250,
      volume: 10000000,
      buyerVolume: 7000000,
      sellerVolume: 3000000,
      cumDelta: 18500,
      isClosed: false
    }];

    const hyp = decisionEngine.evaluateOpportunity({
      ativo: 'WIN',
      currentPrice: 171250, // > VAH ((171000+171300)/2 = 171150) + agressão 70% + delta +18500
      base1mCandles: oneLiveCandle,
      macroBias: 0,
      cumulativeDelta: 18500,
      aggressionRatio: 70.0,
      platformIndicators: liveIndicators,
      platformClock: '09:35'
    });

    const strat = strategyManager.evaluateStrategies({
      ativo: 'WIN',
      currentPrice: 171250,
      base1mCandles: oneLiveCandle,
      platformIndicators: liveIndicators,
      cumulativeDelta: 18500,
      aggressionRatio: 70.0,
      platformClock: '09:35'
    });

    assert.strictEqual(strat.triggered, false, 'Com 1 candle ao vivo NÃO pode haver sinal (perfil de volume inexistente)');
    assert.ok(/Aquecimento|insuficientes/i.test(strat.reason || ''), `Motivo inesperado: ${strat.reason}`);
    assert.strictEqual(hyp.isApproved, false, 'Hipótese não pode ser aprovada em aquecimento do feed');
    assert.notStrictEqual(hyp.decision, 'BUY_MARKET');
  });

  // 10. Delta e volume por candle = variação do minuto, nunca o acumulado do dia
  await runTest('Feed ao vivo: delta/volume do candle são variação do minuto (não o acumulado do dia)', async () => {
    let t = 1700000000000;
    const mk = (price, cumDelta, finVol) => ({ success: true, latencyMs: 300, platformState: { asset: 'WINZ26' },
      marketData: { candle: { open: price, high: price + 20, low: price - 20, close: price }, cumulativeDelta: String(cumDelta), cumulativeDeltaNumeric: cumDelta, financialVolume: finVol } });
    const q = [mk(178000, -58000, 8.0e9), mk(178000, -57800, 8.0e9 + 3.5e7), mk(177980, -57300, 8.0e9 + 9.0e7)];
    const feed = new LiveMarketFeed({ extractor: async () => q.shift(), now: () => t });
    await feed.poll(); t += 5000; await feed.poll(); t += 5000; await feed.poll();
    const c = feed.getCandles('WIN')[0];
    assert.strictEqual(c.candleDelta, 700, `candleDelta deveria ser +700 (variação), veio ${c.candleDelta}`);
    assert.ok(c.volume < 5000, `volume do candle deveria ser de contratos do minuto, veio ${c.volume}`);
    assert.ok(c.buyerVolume > c.sellerVolume, 'Fluxo comprador (+700) deve gerar buyer > seller');
    assert.ok(feed.lastAggressionRatio.WIN > 50, 'Agressão deve refletir o candle (compradora)');
  });

  // 11. Salto absurdo de delta (erro de OCR) é rejeitado
  await runTest('Feed ao vivo: salto absurdo de Cumulative Delta (erro de OCR) não gera agressão artificial', async () => {
    let t = 1700000000000;
    const mk = (cumDelta) => ({ success: true, latencyMs: 300, platformState: { asset: 'WINZ26' },
      marketData: { candle: { open: 178000, high: 178020, low: 177980, close: 178000 }, cumulativeDelta: String(cumDelta), cumulativeDeltaNumeric: cumDelta, financialVolume: 0 } });
    const q = [mk(12000), mk(12100), mk(-58850), mk(12150)];
    const feed = new LiveMarketFeed({ extractor: async () => q.shift(), now: () => t });
    for (let i = 0; i < 4; i++) { await feed.poll(); t += 5000; }
    const c = feed.getCandles('WIN')[0];
    assert.strictEqual(c.candleDelta, 150, `Leitura -58850 deveria ser descartada; candleDelta=${c.candleDelta}`);
  });

  // 12. Resultado registrado quando a plataforma zera: limitado ao stop/gain do usuário (200 pts)
  await runTest('Saída zerada pelo Profit é registrada no máximo no stop (-200) e no gain (+200) do usuário', () => {
    const buy = { side: 'BUY', entryPrice: 178000, targetExtendedByUser: false };
    const sell = { side: 'SELL', entryPrice: 177960, targetExtendedByUser: false };
    assert.strictEqual(engine.resolvePlatformExitPrice(sell, 178256), 178160, 'Venda: -296 percebido deve virar -200');
    assert.strictEqual(engine.resolvePlatformExitPrice(buy, 177700), 177800, 'Compra: -300 percebido deve virar -200');
    assert.strictEqual(engine.resolvePlatformExitPrice(buy, 178350), 178200, 'Compra: +350 percebido sem extensão vira +200');
    assert.strictEqual(engine.resolvePlatformExitPrice(buy, 177900), 177900, 'Perda dentro do stop permanece');
    assert.strictEqual(engine.resolvePlatformExitPrice({ ...buy, targetExtendedByUser: true }, 178350), 178350, 'Gain estendido pelo usuário não é cortado');
  });

  try { fs.unlinkSync(tmpConfig); } catch { /* ok */ }
  safetyWatchdog.resetDailyMetrics();
  riskManager.currentPosition = null;
  riskManager.lastTradeTime = 0;

  console.log('\n================================================================');
  console.log(` RESULTADO FINAL: ${passed}/${total} TESTES APROVADOS (${((passed / total) * 100).toFixed(1)}%)`);
  console.log('================================================================');
  if (passed !== total) process.exit(1);
})();
