/**
 * model-registry-champion.js
 * Model Registry + Champion / Challenger + Rollback persistido em trader_agent_learning.db.
 *
 * Regras de promoção do Challenger:
 * - Expectativa líquida superior ou dentro de margem mínima (-0.05 pts).
 * - Drawdown máximo aceitável.
 * - Robustez fora da amostra (Blind Test / Walk-Forward).
 * - Validação em Replay e Paper Trading obrigatória antes de promover.
 * - Rollback imediato para o Champion anterior preservando histórico completo.
 */

class ModelRegistryChampion {
  constructor(experienceDb) {
    this.db = experienceDb;
  }

  registerModel({ modelId, modelName, ativo, algorithm, version, role = 'CHALLENGER', datasetId = null, artifactPath = null, metadata = {} }) {
    this.db.db.prepare(`
      INSERT OR REPLACE INTO model_registry (model_id, model_name, ativo, algorithm, version, role, dataset_id, artifact_path, created_at, promoted_at, metadata_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      modelId, modelName, ativo, algorithm, version, role, datasetId, artifactPath,
      new Date().toISOString(), role === 'CHAMPION' ? new Date().toISOString() : null, JSON.stringify(metadata)
    );
    return modelId;
  }

  recordMetrics({ modelId, split = 'OUT_OF_SAMPLE', accuracy = 0, auc = 0, brierScore = 0.25, profitFactor = 0, expectancyPts = 0, maxDrawdownPts = 0, winRatePct = 0, extra = {} }) {
    this.db.db.prepare(`
      INSERT INTO model_metrics (model_id, evaluated_at, split, accuracy, auc, brier_score, profit_factor, expectancy_pts, max_drawdown_pts, win_rate_pct, metrics_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      modelId, new Date().toISOString(), split, accuracy, auc, brierScore,
      profitFactor, expectancyPts, maxDrawdownPts, winRatePct, JSON.stringify(extra)
    );
  }

  getChampion(modelName, ativo) {
    return this.db.db.prepare(`
      SELECT * FROM model_registry WHERE model_name = ? AND ativo = ? AND role = 'CHAMPION' ORDER BY promoted_at DESC LIMIT 1
    `).get(modelName, ativo) || null;
  }

  evaluatePromotion({ challengerId, replayValidated = false, paperValidated = false, maxAllowedDrawdownPts = 60 }) {
    const ch = this.db.db.prepare('SELECT * FROM model_registry WHERE model_id = ?').get(challengerId);
    if (!ch) return { promoted: false, reason: 'Challenger não encontrado.' };

    const chMetrics = this.db.db.prepare("SELECT * FROM model_metrics WHERE model_id = ? AND split = 'OUT_OF_SAMPLE' ORDER BY id DESC LIMIT 1").get(challengerId);
    if (!chMetrics) return { promoted: false, reason: 'Challenger sem métricas fora da amostra (OUT_OF_SAMPLE).' };

    if (!replayValidated || !paperValidated) {
      return { promoted: false, reason: 'Promoção bloqueada: requer validação em Replay e Paper Trading.' };
    }
    if (chMetrics.max_drawdown_pts > maxAllowedDrawdownPts) {
      return { promoted: false, reason: `Drawdown (${chMetrics.max_drawdown_pts}) excede o limite (${maxAllowedDrawdownPts}).` };
    }
    if (chMetrics.brier_score > 0.28) {
      return { promoted: false, reason: `Calibração insuficiente (Brier=${chMetrics.brier_score} > 0.28).` };
    }

    const currentChamp = this.getChampion(ch.model_name, ch.ativo);
    if (currentChamp) {
      const champMetrics = this.db.db.prepare("SELECT * FROM model_metrics WHERE model_id = ? AND split = 'OUT_OF_SAMPLE' ORDER BY id DESC LIMIT 1").get(currentChamp.model_id);
      if (champMetrics && chMetrics.expectancy_pts < (champMetrics.expectancy_pts - 0.05)) {
        return { promoted: false, reason: `Expectativa líquida do Challenger (${chMetrics.expectancy_pts}) inferior ao Champion (${champMetrics.expectancy_pts}).` };
      }
      this.db.db.prepare("UPDATE model_registry SET role = 'ARCHIVED' WHERE model_id = ?").run(currentChamp.model_id);
    }

    this.db.db.prepare("UPDATE model_registry SET role = 'CHAMPION', promoted_at = ? WHERE model_id = ?").run(new Date().toISOString(), challengerId);
    return { promoted: true, newChampionId: challengerId, previousChampionId: currentChamp ? currentChamp.model_id : null };
  }

  rollback(modelName, ativo) {
    const current = this.getChampion(modelName, ativo);
    const prev = this.db.db.prepare(`
      SELECT * FROM model_registry WHERE model_name = ? AND ativo = ? AND role = 'ARCHIVED' ORDER BY created_at DESC LIMIT 1
    `).get(modelName, ativo);

    if (!prev) return { rolledBack: false, reason: 'Nenhum Champion anterior arquivado para rollback.' };
    if (current) {
      this.db.db.prepare("UPDATE model_registry SET role = 'ROLLED_BACK' WHERE model_id = ?").run(current.model_id);
    }
    this.db.db.prepare("UPDATE model_registry SET role = 'CHAMPION', promoted_at = ? WHERE model_id = ?").run(new Date().toISOString(), prev.model_id);
    return { rolledBack: true, restoredChampionId: prev.model_id, rolledBackId: current ? current.model_id : null };
  }
}

module.exports = { ModelRegistryChampion };
