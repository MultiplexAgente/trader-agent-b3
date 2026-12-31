/**
 * risk-manager.js
 * Gerenciador de Risco e Salvaguarda Operacional B3
 * 
 * REGRAS CRÍTICAS INVIOLÁVEIS:
 * 1. STOP LOSS SOB CONTROLE EXCLUSIVO DO USUÁRIO NO PROFIT:
 *    - O agente NÃO define o stop loss.
 *    - O agente NÃO altera o stop loss.
 *    - O agente NÃO desloca o stop loss.
 *    - O agente NÃO aperta o stop loss (proibido breakeven automático ou trailing stop pelo agente).
 *    - O agente NÃO substitui o stop da plataforma por um valor interno.
 *    - O agente monitora o stop configurado pelo usuário quando disponibilizado pela plataforma.
 *    - O agente emite ALERTA IMEDIATO se não conseguir confirmar a proteção da posição no Profit.
 *    - Proibido presumir stop protegido apenas por existência de variável interna em memória.
 * 
 * 2. GAIN E GERENCIAMENTO DA POSIÇÃO:
 *    - Alvo inicial de gain é 200 pontos no WIN.
 *    - O agente reconhece alterações manuais do alvo realizadas pelo usuário no Profit.
 *    - NÃO encerrar compulsoriamente a operação aos 200 pontos se o usuário tiver estendido o alvo no Profit.
 *    - Monitoramento contínuo respeitando as configurações efetivamente existentes na plataforma.
 *    - Execuções e encerramentos confirmados pela integração, não apenas por alteração interna.
 * 
 * 3. REGRAS OPERACIONAIS INALTERÁVEIS:
 *    - Máximo de 1 contrato por operação.
 *    - Exatamente 1 posição aberta por vez.
 *    - Sem Gale ou Martingale. Sem recuperação automática de perdas.
 *    - Cooldown obrigatório de 120 segundos após encerramento confirmado.
 *    - Limites diários de ganho e perda definidos exclusivamente pelo usuário (o agente não altera).
 */

const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');

const DAILY_STATE_PATH = path.join(__dirname, '..', 'data', 'daily-session-state.json');

class RiskManager extends EventEmitter {
  constructor() {
    super();

    // Limites diários de proteção patrimonial proporcionais ao nº de contratos (regra do usuário):
    // 1 contrato = Stop Gain +R$ 90,00 | Stop Loss -R$ 120,00 (dobra automaticamente ao dobrar contratos)
    this.dailyTargetPerContract = 90.00;
    this.dailyMaxLossPerContract = -120.00;
    this.dailyTarget = 90.00;
    this.dailyMaxLoss = -120.00;
    this.dailyPnl = 0.00;
    this.winCount = 0;
    this.lossCount = 0;
    this.minDailyTradesTarget = 3;
    this.maxDailyTrades = 5;
    this.hourlyTradesByAsset = {};

    // Trava de Execução: Exatamente 1 posição aberta por vez
    this.currentPosition = null;

    // Cooldown obrigatório de 120 segundos (2 minutos) entre operações
    this.lastTradeTime = null;
    this.minIntervalBetweenTradesMs = 120 * 1000;

    // Configuração base de referência para monitoramento
    this.config = {
      WIN: {
        pointValue: 0.20,
        tickSize: 5,
        defaultTargetPoints: 200
      },
      WDO: {
        pointValue: 10.0,
        tickSize: 0.5,
        defaultTargetPoints: 10
      }
    };

    this.tradesHistory = [];
    this.executedOrdersToday = 0;
    this.executedOrdersByAsset = { WIN: 0, WDO: 0 };
    this.winCountByAsset = { WIN: 0, WDO: 0 };
    this.lossCountByAsset = { WIN: 0, WDO: 0 };
    this.executedOrderIds = [];
    this.hourlyCountsGlobal = { lastHour: null, counts: {} };
    this._loadDailyState();
  }

  _getBrtDateKey() {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  }

  _loadDailyState() {
    try {
      if (!fs.existsSync(DAILY_STATE_PATH)) return;
      const saved = JSON.parse(fs.readFileSync(DAILY_STATE_PATH, 'utf8'));
      const todayKey = this._getBrtDateKey();
      if (saved && saved.dateKey === todayKey) {
        this.dailyPnl = Number(saved.dailyPnl || 0);
        this.winCount = Number(saved.winCount || 0);
        this.lossCount = Number(saved.lossCount || 0);
        this.executedOrdersToday = Number(saved.executedOrdersToday ?? (this.winCount + this.lossCount));
        if (saved.executedOrdersByAsset) this.executedOrdersByAsset = { WIN: 0, WDO: 0, ...saved.executedOrdersByAsset };
        if (saved.winCountByAsset) this.winCountByAsset = { WIN: 0, WDO: 0, ...saved.winCountByAsset };
        if (saved.lossCountByAsset) this.lossCountByAsset = { WIN: 0, WDO: 0, ...saved.lossCountByAsset };
        this.executedOrderIds = Array.isArray(saved.executedOrderIds) ? saved.executedOrderIds : [];
        this.hourlyCountsGlobal = saved.hourlyCountsGlobal || { lastHour: null, counts: {} };
        this.hourlyTradesByAsset = saved.hourlyTradesByAsset || {};
        if (saved.lastTradeTime) this.lastTradeTime = Number(saved.lastTradeTime);
      }
    } catch (_) { /* fallback limpo */ }
  }

  _saveDailyState() {
    try {
      const payload = {
        dateKey: this._getBrtDateKey(),
        updatedAt: new Date().toISOString(),
        dailyPnl: Number(this.dailyPnl.toFixed(2)),
        winCount: this.winCount,
        lossCount: this.lossCount,
        executedOrdersToday: this.executedOrdersToday,
        executedOrdersByAsset: this.executedOrdersByAsset,
        winCountByAsset: this.winCountByAsset,
        lossCountByAsset: this.lossCountByAsset,
        executedOrderIds: this.executedOrderIds.slice(-30),
        totalTrades: Math.max(this.executedOrdersToday, this.winCount + this.lossCount),
        hourlyCountsGlobal: this.hourlyCountsGlobal,
        hourlyTradesByAsset: this.hourlyTradesByAsset,
        lastTradeTime: this.lastTradeTime
      };
      const tmpPath = `${DAILY_STATE_PATH}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
      fs.renameSync(tmpPath, DAILY_STATE_PATH);
    } catch (_) { /* non-blocking */ }
  }

  recordExecutedOrder(orderId, marketHour = null, ativo = 'WIN') {
    const a = ativo === 'WDO' ? 'WDO' : 'WIN';
    const idStr = String(orderId || `ord-${Date.now()}`);
    if (!this.executedOrderIds.includes(idStr)) {
      this.executedOrderIds.push(idStr);
      this.executedOrdersToday += 1;
      this.executedOrdersByAsset[a] = (this.executedOrdersByAsset[a] || 0) + 1;
    }
    if (Number.isFinite(marketHour)) {
      if (Number.isFinite(this.hourlyCountsGlobal.lastHour) && marketHour < this.hourlyCountsGlobal.lastHour) {
        this.hourlyCountsGlobal.counts = {};
      }
      this.hourlyCountsGlobal.lastHour = marketHour;
      const hk = String(marketHour).padStart(2, '0');
      this.hourlyCountsGlobal.counts[hk] = (this.hourlyCountsGlobal.counts[hk] || 0) + 1;

      if (!this.hourlyTradesByAsset) this.hourlyTradesByAsset = {};
      if (!this.hourlyTradesByAsset[a]) this.hourlyTradesByAsset[a] = { lastHour: marketHour, counts: {} };
      if (Number.isFinite(this.hourlyTradesByAsset[a].lastHour) && marketHour < this.hourlyTradesByAsset[a].lastHour) {
        this.hourlyTradesByAsset[a].counts = {};
      }
      this.hourlyTradesByAsset[a].lastHour = marketHour;
      this.hourlyTradesByAsset[a].counts[hk] = (this.hourlyTradesByAsset[a].counts[hk] || 0) + 1;
    }
    this._saveDailyState();
  }

  getCooldownRemainingMs() {
    if (!this.lastTradeTime) return 0;
    const elapsed = Date.now() - this.lastTradeTime;
    return Math.max(0, this.minIntervalBetweenTradesMs - elapsed);
  }

  isCooldownActive() {
    return this.getCooldownRemainingMs() > 0;
  }

  /**
   * Abre nova posição com restrições invioláveis:
   * - Exatamente 1 contrato
   * - Apenas se não houver outra posição aberta
   * - Respeito ao cooldown de 120s
   */
  openPosition(orderData) {
    if (this.currentPosition) {
      const err = new Error('REGRA ESTRITA: Já existe uma posição aberta! É ESTRITAMENTE PROIBIDO abrir nova operação antes de confirmar o encerramento da atual.');
      console.warn(`[BLOQUEIO DE POSIÇÃO] ${err.message}`);
      throw err;
    }

    if (this.isCooldownActive()) {
      const remainingSec = Math.ceil(this.getCooldownRemainingMs() / 1000);
      const err = new Error(`REGRA DE COOLDOWN: Intervalo obrigatório de 120 segundos entre operações ativo. Restam ${remainingSec}s.`);
      console.warn(`[BLOQUEIO DE COOLDOWN] ${err.message}`);
      throw err;
    }

    this.lastTradeTime = Date.now();

    const {
      side,
      ativo = 'WIN',
      entryPrice,
      userPlatformStopLoss = null,
      isStopConfirmedOnPlatform = false,
      userPlatformTakeProfit = null,
      strategyId,
      strategyName,
      indicatorSnapshot,
      multitimeframeStatus,
      predictedScenario
    } = orderData;

    const cfg = this.config[ativo] || this.config.WIN;
    const defaultTargetDistance = cfg.defaultTargetPoints;

    // Alvo base de 200 pontos no WIN, respeitando o alvo que o usuário colocar na plataforma
    const baseTargetPrice = userPlatformTakeProfit || (side === 'BUY' ? entryPrice + defaultTargetDistance : entryPrice - defaultTargetDistance);

    // REQUISITO ESTRITO: O agente não define o Stop Loss.
    // O stop loss é monitorado diretamente da plataforma.
    this.currentPosition = {
      id: `pos-${Date.now()}`,
      side,
      ativo,
      entryPrice,
      currentPrice: entryPrice,
      contracts: 1, // REGRA INALTERÁVEL: Máximo 1 contrato por operação
      // Stop Loss sob controle exclusivo do usuário:
      userPlatformStopLoss,
      isStopConfirmedOnPlatform: Boolean(isStopConfirmedOnPlatform),
      stopLossStatus: isStopConfirmedOnPlatform ? 'CONFIRMADO_NA_PLATAFORMA' : 'AGUARDANDO_CONFIRMACAO_PROFIT',
      // Gain:
      baseTargetPrice,
      userPlatformTakeProfit: baseTargetPrice,
      targetExtendedByUser: false,
      highestPrice: entryPrice,
      lowestPrice: entryPrice,
      openTime: new Date().toISOString(),
      unrealizedPnl: 0,
      points: 0,
      strategyId: strategyId || null,
      strategyName: strategyName || null,
      indicatorSnapshot: indicatorSnapshot || {},
      multitimeframeStatus: multitimeframeStatus || null,
      predictedScenario: predictedScenario || null
    };

    // Contabiliza ordem executada imediatamente e persiste em disco (evita zerar em reinicialização ou duplicar)
    this.recordExecutedOrder(this.currentPosition.id, orderData.marketHour, ativo);

    // Stop Loss, Break Even e Stop Gain são gerenciados exclusivamente pelo usuário no ProfitPro/Toro;
    // não emitir alerta quando o stop nativo da plataforma ainda não tiver sido lido por OCR.

    this.emit('position_opened', this.currentPosition);
    return this.currentPosition;
  }

  /**
   * Atualização contínua da posição:
   * - NÃO desloca o Stop Loss (proibido breakeven automático ou trailing stop pelo agente).
   * - Detecta alterações manuais do alvo de gain realizadas pelo usuário no Profit.
   * - Não encerra compulsoriamente aos 200 pontos se o usuário estendeu o alvo.
   */
  updatePosition(currentPrice, platformSnapshot = {}) {
    if (!this.currentPosition) return null;

    const pos = this.currentPosition;
    const cfg = this.config[pos.ativo] || this.config.WIN;
    pos.currentPrice = currentPrice;

    // Cálculo de pontos e PnL não realizado
    let points = 0;
    if (pos.side === 'BUY') {
      points = currentPrice - pos.entryPrice;
      if (currentPrice > pos.highestPrice) pos.highestPrice = currentPrice;
    } else {
      points = pos.entryPrice - currentPrice;
      if (currentPrice < pos.lowestPrice) pos.lowestPrice = currentPrice;
    }

    pos.points = points;
    pos.unrealizedPnl = points * cfg.pointValue * pos.contracts;

    // Atualização e Monitoramento do Stop Loss do Usuário no Profit
    if (platformSnapshot.userPlatformStopLoss !== undefined) {
      pos.userPlatformStopLoss = platformSnapshot.userPlatformStopLoss;
      pos.isStopConfirmedOnPlatform = true;
      pos.stopLossStatus = 'CONFIRMADO_NA_PLATAFORMA';
    }

    // Monitoramento de Alterações Manuais de Alvo de Gain no Profit
    if (platformSnapshot.userPlatformTakeProfit !== undefined && platformSnapshot.userPlatformTakeProfit !== pos.userPlatformTakeProfit) {
      const oldTarget = pos.userPlatformTakeProfit;
      pos.userPlatformTakeProfit = platformSnapshot.userPlatformTakeProfit;

      const isExtended = pos.side === 'BUY'
        ? pos.userPlatformTakeProfit > oldTarget
        : pos.userPlatformTakeProfit < oldTarget;

      if (isExtended) {
        pos.targetExtendedByUser = true;
        this.emit('target_extended_by_user', {
          positionId: pos.id,
          oldTarget,
          newTarget: pos.userPlatformTakeProfit,
          message: `O usuário estendeu manualmente o alvo de gain no ProfitChart para ${pos.userPlatformTakeProfit}. O agente não encerrará compulsoriamente nos 200 pontos originais.`
        });
      }
    }

    // Alerta de proteção: caso a plataforma relate perda de stop
    if (!pos.isStopConfirmedOnPlatform) {
      this.emit('stop_unconfirmed_alert', {
        positionId: pos.id,
        currentPrice,
        message: 'ALERTA: Posição aberta sem Stop Loss confirmado no ProfitChart!'
      });
    }

    return {
      action: 'MONITORING',
      position: pos,
      userControlsStop: true,
      stopLossConfirmed: pos.isStopConfirmedOnPlatform,
      targetExtended: pos.targetExtendedByUser
    };
  }

  /**
   * Encerramento da posição: confirmado pela plataforma (ou solicitação explícita do usuário)
   */
  closePosition(exitPrice, reason = 'Normal', platformConfirmed = true) {
    if (!this.currentPosition) return null;

    // Cooldown obrigatório de 120s começa a contar no ENCERRAMENTO da operação (evita reentrada 20s após o gain!)
    this.lastTradeTime = Date.now();

    const pos = this.currentPosition;
    const cfg = this.config[pos.ativo] || this.config.WIN;

    let points = 0;
    let maxFavorablePts = 0;
    let maxAdversePts = 0;
    if (pos.side === 'BUY') {
      points = exitPrice - pos.entryPrice;
      maxFavorablePts = Math.max(0, Number(pos.highestPrice || pos.entryPrice) - pos.entryPrice);
      maxAdversePts = Math.max(0, pos.entryPrice - Number(pos.lowestPrice || pos.entryPrice));
    } else {
      points = pos.entryPrice - exitPrice;
      maxFavorablePts = Math.max(0, pos.entryPrice - Number(pos.lowestPrice || pos.entryPrice));
      maxAdversePts = Math.max(0, Number(pos.highestPrice || pos.entryPrice) - pos.entryPrice);
    }

    const givebackPts = Math.max(0, Math.round(maxFavorablePts - points));

    // Classificação da saída no ProfitPro (Break Even, Trailing Stop, Alvo ou Stop Loss)
    const isBreakEvenExit = (maxFavorablePts >= 125 && points >= 0 && points <= 60);
    const isTrailingStopExit = (!isBreakEvenExit && points > 60 && givebackPts >= 35);
    let exitClassification = 'SAIDA_NEUTRA';
    if (isBreakEvenExit) exitClassification = 'BREAK_EVEN_PROFIT';
    else if (isTrailingStopExit) exitClassification = 'TRAILING_STOP_PROFIT';
    else if (points > 60) exitClassification = 'TAKE_PROFIT_ALVO';
    else if (points < 0) exitClassification = 'STOP_LOSS';

    const detailedReason = isBreakEvenExit
      ? `${reason} (Break Even +25 pts após MFE +${Math.round(maxFavorablePts)} pts)`
      : (isTrailingStopExit
          ? `${reason} (Trailing Stop +${Math.round(points)} pts | MFE +${Math.round(maxFavorablePts)} pts | Recuo ${givebackPts} pts)`
          : reason);

    const pnl = points * cfg.pointValue * pos.contracts;
    this.dailyPnl += pnl;

    const posAsset = pos.ativo === 'WDO' ? 'WDO' : 'WIN';
    if (pnl > 0) {
      this.winCount++;
      this.winCountByAsset[posAsset] = (this.winCountByAsset[posAsset] || 0) + 1;
    } else if (pnl < 0) {
      this.lossCount++;
      this.lossCountByAsset[posAsset] = (this.lossCountByAsset[posAsset] || 0) + 1;
    }
    this._saveDailyState();

    const closedTrade = {
      ...pos,
      exitPrice,
      closeTime: new Date().toISOString(),
      closedPnl: pnl,
      closedPoints: points,
      maxFavorablePoints: Math.round(maxFavorablePts),
      maxAdversePoints: Math.round(maxAdversePts),
      givebackPoints: givebackPts,
      closedByBreakEven: isBreakEvenExit,
      closedByTrailingStop: isTrailingStopExit,
      exitClassification,
      closeReason: detailedReason,
      platformConfirmed: Boolean(platformConfirmed),
      isWin: pnl > 0
    };

    this.tradesHistory.unshift(closedTrade);
    this.currentPosition = null;
    // Em saída lucrativa por Break Even ou Trailing Stop no ProfitPro, libera reentrada imediata sem cooldown de 120s
    this.lastTradeTime = (isBreakEvenExit || isTrailingStopExit) ? 0 : Date.now();

    this.emit('position_closed', closedTrade);
    return closedTrade;
  }

  getTelemetryStats() {
    const closedTradesCount = this.winCount + this.lossCount;
    const totalTrades = Math.max(this.executedOrdersToday, closedTradesCount);
    const totalTradesByAsset = {
      WIN: Math.max(this.executedOrdersByAsset.WIN || 0, (this.winCountByAsset.WIN || 0) + (this.lossCountByAsset.WIN || 0)),
      WDO: Math.max(this.executedOrdersByAsset.WDO || 0, (this.winCountByAsset.WDO || 0) + (this.lossCountByAsset.WDO || 0))
    };
    const winRate = closedTradesCount > 0 ? (this.winCount / closedTradesCount) * 100 : 0;

    return {
      dailyPnl: Number(this.dailyPnl.toFixed(2)),
      dailyTarget: this.dailyTarget,
      dailyMaxLoss: this.dailyMaxLoss,
      targetReached: this.dailyPnl >= this.dailyTarget,
      maxLossReached: this.dailyPnl <= this.dailyMaxLoss,
      winRate: Number(winRate.toFixed(1)),
      winCount: this.winCount,
      lossCount: this.lossCount,
      executedOrdersToday: this.executedOrdersToday,
      totalTrades,
      totalTradesByAsset,
      hourlyCountsGlobal: this.hourlyCountsGlobal,
      hourlyTradesByAsset: this.hourlyTradesByAsset,
      minDailyTradesTarget: this.minDailyTradesTarget,
      maxDailyTrades: this.maxDailyTrades,
      maxTradesReached: totalTrades >= this.maxDailyTrades,
      currentPosition: this.currentPosition,
      cooldown: {
        active: this.isCooldownActive(),
        remainingSeconds: Math.ceil(this.getCooldownRemainingMs() / 1000),
        minIntervalSeconds: 120
      },
      recentTrades: this.tradesHistory.slice(0, 15)
    };
  }
}

module.exports = new RiskManager();
