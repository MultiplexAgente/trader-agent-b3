/**
 * daily-learning-pipeline.js
 * Daily Learning Pipeline (Pós-Pregão) + Experimentos Comparativos de Stop/Alvo (Seção 9.7 e 12).
 *
 * Regras:
 * - Não modifica modelos aprovados durante o pregão.
 * - Não treina com resultados ainda não resolvidos.
 * - Mantém separação temporal estrita (zero data leakage).
 * - Executa experimentos comparativos de Stop & Alvo (1R, 1.5R, 2R, 3R; estrutural vs ATR vs trailing)
 *   independentemente para WIN e WDO.
 * - Persiste run em daily_learning_runs + agent_reports + backup do banco.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { ExperienceDatabase } = require('./experience-database');
const { TradeEvaluatorAI } = require('./trade-evaluator-ai');
const { AdaptiveRiskExitEngine } = require('./adaptive-risk-exit-engine');
const { ModelRegistryChampion } = require('./model-registry-champion');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const VENV_PY = path.join(ROOT, '.venv', 'Scripts', 'python.exe');

class DailyLearningPipeline {
  constructor(dbPath = null) {
    this.db = dbPath ? new ExperienceDatabase(dbPath) : new ExperienceDatabase();
    this.evaluator = new TradeEvaluatorAI();
    this.riskExit = new AdaptiveRiskExitEngine();
    this.registry = new ModelRegistryChampion(this.db);
  }

  /**
   * 9.7 Experimento Comparativo de Stop & Alvo fora da amostra (WIN e WDO independentes)
   */
  runStopTargetExperiments(ativo = 'WDO') {
    const file = path.join(DATA_DIR, ativo === 'WIN' ? 'candles-1m-win-real.json' : 'candles-1m-wdo-real.json');
    if (!fs.existsSync(file)) return { ok: false, reason: `Arquivo ausente: ${file}` };
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    // Usa os últimos 30% cronológicos (fora da amostra) agregados em 5M
    const split = Math.floor(raw.length * 0.70);
    const oos = raw.slice(split);
    const bars5m = [];
    for (let i = 0; i < oos.length; i += 5) {
      const chunk = oos.slice(i, i + 5);
      if (!chunk.length) continue;
      bars5m.push({
        open: chunk[0].open,
        high: Math.max(...chunk.map(c => c.high)),
        low: Math.min(...chunk.map(c => c.low)),
        close: chunk[chunk.length - 1].close,
        delta: chunk.reduce((s, c) => s + Number(c.delta || 0), 0)
      });
    }

    const isWdo = ativo === 'WDO';
    const baseAtr = isWdo ? 4.0 : 140;
    const targetsR = [1.0, 1.5, 2.0, 3.0];
    const modes = ['STRUCTURAL_FIXED', 'TRAILING_3_PHASES', 'TRAILING_HYBRID_OF'];
    const experiments = [];

    for (const mode of modes) {
      for (const targetR of targetsR) {
        let trades = 0, wins = 0, netPts = 0, grossWin = 0, grossLoss = 0, totalGiveback = 0, eq = 0, peak = 0, maxDd = 0;
        for (let i = 10; i < bars5m.length - 15; i += 10) {
          const b = bars5m[i];
          const side = b.delta >= 0 ? 'BUY' : 'SELL';
          const plan = this.riskExit.planEntryRisk({
            ativo,
            side,
            entryPrice: b.close,
            structuralLow: Math.min(bars5m[i - 1].low, b.low),
            structuralHigh: Math.max(bars5m[i - 1].high, b.high),
            atr: baseAtr,
            targetR
          });
          if (!plan.approved) continue;

          const pos = { ...plan, id: `exp-${mode}-${targetR}-${i}` };
          let exitPx = bars5m[i + 12].close;
          let mfe = 0;
          for (let j = i + 1; j <= i + 12; j++) {
            const f = bars5m[j];
            const fav = side === 'BUY' ? (f.high - pos.entryPrice) : (pos.entryPrice - f.low);
            if (fav > mfe) mfe = fav;
            if (mode === 'STRUCTURAL_FIXED') {
              const hitS = side === 'BUY' ? (f.low <= pos.stopLoss) : (f.high >= pos.stopLoss);
              const hitT = side === 'BUY' ? (f.high >= pos.takeProfit) : (f.low <= pos.takeProfit);
              if (hitS) { exitPx = pos.stopLoss; break; }
              if (hitT) { exitPx = pos.takeProfit; break; }
            } else {
              const upd = this.riskExit.updatePosition(pos, {
                currentPrice: f.close,
                barHigh: f.high,
                barLow: f.low,
                atr: baseAtr,
                orderflow: mode === 'TRAILING_HYBRID_OF' ? { candleDelta: f.delta, aggressionBuyPct: f.delta >= 0 ? 56 : 44 } : {}
              });
              if (upd.exitTriggered) { exitPx = upd.exitPrice; break; }
            }
          }
          const slip = isWdo ? 0.5 : 15;
          const pts = (side === 'BUY' ? (exitPx - pos.entryPrice) : (pos.entryPrice - exitPx)) - slip;
          trades++;
          if (pts > 0) { wins++; grossWin += pts; } else { grossLoss += Math.abs(pts); }
          netPts += pts;
          totalGiveback += Math.max(0, mfe - pts);
          eq += pts;
          if (eq > peak) peak = eq;
          maxDd = Math.max(maxDd, peak - eq);
        }
        experiments.push({
          ativo,
          mode,
          targetR,
          trades,
          winRatePct: trades ? Number(((wins / trades) * 100).toFixed(1)) : 0,
          expectancyPts: trades ? Number((netPts / trades).toFixed(2)) : 0,
          profitFactor: grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : 0,
          maxDrawdownPts: Number(maxDd.toFixed(2)),
          avgGivebackPts: trades ? Number((totalGiveback / trades).toFixed(2)) : 0
        });
      }
    }
    return { ok: true, ativo, experiments };
  }

  runPostMarket({ runPythonMl = false } = {}) {
    const runId = `daily-${Date.now()}`;
    const startedAt = new Date().toISOString();
    const runDate = startedAt.slice(0, 10);

    const wdoExp = this.runStopTargetExperiments('WDO');
    const winExp = this.runStopTargetExperiments('WIN');

    let mlOutput = null;
    let rlOutput = null;
    if (runPythonMl && fs.existsSync(VENV_PY)) {
      try {
        const out = execFileSync(VENV_PY, [path.join(ROOT, 'ml', 'train_supervised_models.py')], { encoding: 'utf8', timeout: 120000 });
        mlOutput = JSON.parse(out);
      } catch (err) {
        mlOutput = { error: err.message };
      }
      try {
        const outRl = execFileSync(VENV_PY, [path.join(ROOT, 'ml', 'train_ppo_agent.py')], { encoding: 'utf8', timeout: 120000 });
        rlOutput = JSON.parse(outRl);
      } catch (err) {
        rlOutput = { error: err.message };
      }
    }

    const backup = this.db.backupDatabase();
    const report = {
      runId,
      runDate,
      stopTargetExperiments: { WDO: wdoExp, WIN: winExp },
      supervisedMl: mlOutput,
      reinforcementLearning: rlOutput,
      backup
    };

    this.db.db.prepare(`
      INSERT INTO daily_learning_runs (run_id, run_date, started_at, finished_at, status, experiences_closed, models_trained, challenger_promoted, report_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      runId, runDate, startedAt, new Date().toISOString(), 'COMPLETED',
      this.db.getSummary().counts.outcomes,
      mlOutput && mlOutput.models ? Object.keys(mlOutput.models).length : 0,
      0,
      JSON.stringify(report)
    );

    this.db.db.prepare(`
      INSERT INTO agent_reports (report_id, created_at, report_type, ativo, summary, payload_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      `rep-${runId}`, new Date().toISOString(), 'DAILY_LEARNING', 'WIN_WDO',
      `Daily Learning concluído (${runDate}) com experimentos Stop/Alvo WIN & WDO e backup do banco.`,
      JSON.stringify(report)
    );

    return report;
  }
}

module.exports = { DailyLearningPipeline };
