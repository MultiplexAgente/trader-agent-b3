/**
 * openai-trader-advisor.js
 * Cérebro Trader Institucional movido por ChatGPT (OpenAI API + Vision High-Detail).
 * Analisa TODOS os pilares antes de cada decisão em QUALQUER timeframe (1M, 2M, 5M, 15M, Renko, etc.):
 * 1. Macroeconomia Oficial (BCB Selic, PTAX, IPCA, Fed, Viés WIN/WDO)
 * 2. Mercados Globais ao Vivo da Internet (DXY, US 10Y, S&P500, Nasdaq, Brent, USD/BRL, IBOV)
 * 3. Notícias do Dia ao Vivo da Internet (InfoMoney, Valor, Money Times, Investing, IBGE, Fed, Google News)
 * 4. Calendário Econômico / Trava de Volatilidade
 * 5. Todos os Indicadores da Tela + Visão de Alta Resolução do Gráfico (Vision)
 * 6. Memória de Aprendizado (Erros e Acertos Recentes)
 * + Gestão Ativa de Posição Aberta (HOLD / MOVE_STOP / CLOSE_NOW)
 */

const fs = require('fs');
const path = require('path');

const ENV_PATH = path.join(__dirname, '..', '.env');
const CHART_SCREENSHOT_PATH = path.join(__dirname, '..', 'screenshots', 'current_toro.png');

function loadEnvFile() {
  try {
    if (!fs.existsSync(ENV_PATH)) return;
    const lines = fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (!process.env[key]) process.env[key] = val;
    }
  } catch (_) {}
}

loadEnvFile();

function buildMacroContext(macroReport) {
  if (!macroReport) return { status: 'SEM_DADOS_MACRO' };
  const news = Array.isArray(macroReport.latestNews)
    ? macroReport.latestNews.slice(0, 12).map(n => ({
        source: n.source,
        headline: n.headline,
        summary: n.summary ? String(n.summary).slice(0, 140) : '',
        time: n.pubDate || n.time || null
      }))
    : [];
  const events = Array.isArray(macroReport.upcomingEvents)
    ? macroReport.upcomingEvents.slice(0, 8).map(e => ({
        title: e.title,
        country: e.country,
        impact: e.impact,
        status: e.status,
        scheduledTime: e.scheduledTime
      }))
    : [];
  return {
    lastUpdate: macroReport.lastUpdate || null,
    winBias: macroReport.winBias ?? 0,
    wdoBias: macroReport.wdoBias ?? 0,
    dataSufficiency: macroReport.dataSufficiency || 'PARCIAL',
    isEventLockout: Boolean(macroReport.isEventLockout),
    lockoutReason: macroReport.lockoutReason || null,
    officialData: macroReport.officialData || {},
    globalMarketsLive: macroReport.globalQuotes || {},
    todaysInternetNews: news,
    economicCalendarEvents: events
  };
}

class OpenAITraderAdvisor {
  constructor() {
    this.totalTokensUsed = 0;
    this.totalCalls = 0;
    this.lastCallAt = 0;
    this.minIntervalMs = 3500;
    this.inFlight = false;
  }

  isConfigured() {
    loadEnvFile();
    return Boolean(process.env.OPENAI_API_KEY && process.env.OPENAI_API_KEY.startsWith('sk-'));
  }

  getModel() {
    return process.env.OPENAI_MODEL || 'gpt-4o-mini';
  }

  async _callOpenAI(systemPrompt, userText, includeChartImage = true, maxTokens = 900) {
    const userContent = [{ type: 'text', text: userText }];

    if (includeChartImage && process.env.OPENAI_USE_VISION !== 'false' && fs.existsSync(CHART_SCREENSHOT_PATH)) {
      try {
        const stat = fs.statSync(CHART_SCREENSHOT_PATH);
        if (Date.now() - stat.mtimeMs < 20000) {
          const b64 = fs.readFileSync(CHART_SCREENSHOT_PATH).toString('base64');
          userContent.push({
            type: 'image_url',
            image_url: { url: `data:image/png;base64,${b64}`, detail: 'high' }
          });
        }
      } catch (_) {}
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 22000);
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`
      },
      body: JSON.stringify({
        model: this.getModel(),
        temperature: 0.15,
        max_tokens: maxTokens,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent }
        ]
      }),
      signal: controller.signal
    });
    clearTimeout(timeout);

    const data = await response.json();
    if (!response.ok) {
      return { ok: false, error: (data && data.error && data.error.message) || `HTTP_${response.status}` };
    }

    const content = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    const parsed = JSON.parse(content || '{}');
    const usage = data.usage || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
    this.totalCalls++;
    this.totalTokensUsed += Number(usage.total_tokens || 0);

    return { ok: true, parsed, usage, model: data.model || this.getModel() };
  }

  /**
   * Análise Completa de Entrada (Macro + Mercados Globais + Notícias da Internet + Calendário + Todos os Indicadores + Vision)
   */
  async analyzeSignal({
    ativo = 'WDO',
    timeframe = 'AUTO',
    triggerReason = 'CANDLE_CLOSE',
    isReplay = false,
    candleColorSignal,
    candleData = {},
    currentPrice,
    platformIndicators = {},
    cumulativeDelta = 0,
    aggressionRatio = 50,
    macroReport = null,
    recentLessons = [],
    includeChartImage = true
  }) {
    if (!this.isConfigured()) return { ok: false, error: 'OPENAI_API_KEY_NOT_CONFIGURED' };
    if (this.inFlight) return { ok: false, error: 'OPENAI_REQUEST_IN_FLIGHT' };
    const now = Date.now();
    if (now - this.lastCallAt < this.minIntervalMs) return { ok: false, error: 'OPENAI_COOLDOWN' };

    this.inFlight = true;
    this.lastCallAt = now;
    try {
      const pi = platformIndicators || {};
      const color = candleColorSignal && candleColorSignal.color ? candleColorSignal.color : 'NEUTRAL';
      const candidateSide = color === 'GREEN' ? 'BUY' : (color === 'RED' ? 'SELL' : 'AUTO_DECIDE');

      const realCumDelta = (pi.cumulativeDeltaNumeric != null && Number.isFinite(Number(pi.cumulativeDeltaNumeric)) && Number(pi.cumulativeDeltaNumeric) !== 0)
        ? Number(pi.cumulativeDeltaNumeric)
        : (Number.isFinite(Number(cumulativeDelta)) ? Number(cumulativeDelta) : 0);
      const realAggression = (Number(pi.powerMeterBuyPct) > 0)
        ? Number(pi.powerMeterBuyPct)
        : (Number(pi.domSessionBuyPct) > 0
            ? Number(pi.domSessionBuyPct)
            : (Number.isFinite(Number(aggressionRatio)) ? Number(aggressionRatio) : 50));

      const px = Number(currentPrice || 0);
      const vwapD = Number(pi.vwapDaily || pi.vwap || 0) || null;
      const ema9 = Number(pi.ema9 || 0) || null;
      const ema21 = Number(pi.ema21 || 0) || null;
      const ema200 = Number(pi.ema200 || 0) || null;
      const atrUp = Number(pi.atrUpper || 0) || null;
      const atrLo = Number(pi.atrLower || 0) || null;

      const marketPayload = {
        ativo,
        timeframe,
        isReplay: Boolean(isReplay),
        triggerReason,
        candleColorRule: color === 'NEUTRAL' ? 'SEM_COR_DECISAO_LIVRE' : color,
        allowedDirections: color === 'GREEN' ? ['BUY', 'WAIT'] : (color === 'RED' ? ['SELL', 'WAIT'] : ['BUY', 'SELL', 'WAIT']),
        currentPrice: px,
        currentCandleOHLC: {
          open: candleData.open || null,
          high: candleData.high || null,
          low: candleData.low || null,
          close: candleData.close || px
        },
        computedStructureSummary: {
          trendEma9vs21: (ema9 && ema21) ? (ema9 > ema21 ? `ALTA (+${(ema9 - ema21).toFixed(2)} pts)` : `BAIXA (${(ema9 - ema21).toFixed(2)} pts)`) : 'INDEFINIDA',
          priceVsVwapDaily: (px && vwapD) ? `${px >= vwapD ? 'ACIMA' : 'ABAIXO'} (${(px - vwapD).toFixed(2)} pts)` : 'N/A',
          priceVsEma9: (px && ema9) ? `${px >= ema9 ? 'ACIMA' : 'ABAIXO'} (${(px - ema9).toFixed(2)} pts)` : 'N/A',
          priceVsEma200: (px && ema200) ? `${px >= ema200 ? 'ACIMA' : 'ABAIXO'} (${(px - ema200).toFixed(2)} pts)` : 'N/A',
          flowSummary: `${realCumDelta > 0 ? 'DELTA_COMPRADOR' : (realCumDelta < 0 ? 'DELTA_VENDEDOR' : 'DELTA_ZERO')} (${realCumDelta}) | Agressor Compra ${realAggression}% vs Venda ${(100 - realAggression).toFixed(0)}%`
        },
        screenIndicators: {
          vwapDaily: vwapD,
          vwapSession: pi.vwapSession || null,
          ema9,
          ema21,
          ema200,
          frassonAtrUpper: atrUp,
          frassonAtrLower: atrLo,
          stochRsi: (pi.stochRsi != null && Number(pi.stochRsi) >= 0) ? Number(pi.stochRsi) : null,
          cumulativeDelta: realCumDelta,
          aggressionBuyPct: realAggression,
          aggressionSellPct: Number((100 - realAggression).toFixed(1)),
          financialVolume: pi.financialVolume || null
        },
        macroAndInternetNews: isReplay
          ? {
              mode: 'REPLAY_HISTORICO',
              note: 'Este é um Replay de data passada. NÃO use falta de notícias nem DXY de hoje para dar WAIT. Decida pela técnica, fluxo e gráfico HD.'
            }
          : buildMacroContext(macroReport),
        recentLessons: (recentLessons || []).slice(0, 6)
      };

      const modeRule = isReplay
        ? 'MODO REPLAY HISTÓRICO: este gráfico é um REPLAY de data passada. Decida 100% pela Estrutura Técnica (VWAP, EMA 9/21/200, Frasson ATR, IFR Estocástico, Price Action no print HD) + Fluxo (Cumulative Delta, Agressor, Volume) + Candle Colorido.'
        : 'MODO PREGÃO AO VIVO: integre Macro (DXY, US10Y, S&P500, Selic, PTAX) + Notícias da Internet + Estrutura Técnica/Vision HD + Fluxo Institucional. REGRA CRÍTICA: ausência de notícias fortes NÃO é motivo para WAIT — é o ambiente NORMAL e FAVORÁVEL para operar técnica + fluxo! Notícias/Macro só vetam quando houver evento extremo ou choque forte claramente CONTRA o trade.';

      const systemPrompt = [
        'Você é um DAY TRADER INSTITUCIONAL ATIVO (IA Autônoma) especialista em Mini-Dólar (WDO) e Mini-Índice (WIN) na B3.',
        'Seu objetivo é IDENTIFICAR E EXECUTAR boas oportunidades de BUY ou SELL A FAVOR DA TENDÊNCIA com disciplina, e NÃO tentar adivinhar topo/fundo contra as médias.',
        modeRule,
        'REGRA DE OURO ANTI-LOSS (APRENDIDA COM ERROS REAIS):',
        '- PROIBIDO vender (SELL) tentando adivinhar topo quando o preço estiver ACIMA da VWAP Diária E ACIMA da EMA 9 e EMA 21 (tendência de alta ativa) — só autorize SELL depois que o preço PERDER a EMA 9!',
        '- PROIBIDO comprar (BUY) tentando adivinhar fundo quando o preço estiver ABAIXO da VWAP Diária E ABAIXO da EMA 9 e EMA 21 (tendência de baixa ativa) — só autorize BUY depois que o preço ROMPER acima da EMA 9!',
        '- PROIBIDO perseguir topo/fundo esticado: NUNCA compre longe acima da EMA 9 (> 5 pts WDO / > 180 pts WIN), colado no Frasson ATR Upper ou com IFR Estocástico >= 0.80; NUNCA venda longe abaixo da EMA 9, colado no Frasson ATR Lower ou com IFR <= 0.20. Priorize entradas em PULLBACK na EMA 9/21 ou rompimento limpo com espaço livre!',
        '- Leia atentamente recentLessons: se houver 2+ ERROS recentes no mesmo lado (ex.: SELL), exija confirmação muito mais forte (preço abaixo da EMA 9 E EMA 21 + fluxo vendedor) antes de repetir esse lado.',
        'Critério objetivo de decisão (em QUALQUER timeframe: 1M, 2M, 5M, 15M, Renko):',
        '1. COMPRA (BUY): autorize BUY (probabilityPct 60-85, confidence MEDIA ou ALTA) quando o preço estiver ACIMA da EMA 9 (e preferencialmente acima da EMA 21/VWAP) com fluxo comprador (Delta positivo ou Agressor >= 51%) ou candle VERDE de força e espaço até o topo do Frasson ATR (IFR < 0.90).',
        '2. VENDA (SELL): autorize SELL (probabilityPct 60-85, confidence MEDIA ou ALTA) quando o preço estiver ABAIXO da EMA 9 (e preferencialmente abaixo da EMA 21/VWAP) com fluxo vendedor (Delta negativo ou Agressor <= 49%) ou candle VERMELHO de força e espaço até o fundo do Frasson ATR (IFR > 0.10).',
        '3. WAIT: use WAIT quando o mercado estiver lateral/indefinido ou quando o fluxo divergir da tendência das médias (ex.: preço acima das médias mas Delta negativo -> NÃO venda contra as médias, dê WAIT!).',
        '4. Em candle VERDE nunca autorize SELL; em candle VERMELHO nunca autorize BUY. Em candle NEUTRAL, decida livremente BUY, SELL ou WAIT.',
        '5. Defina stopPts respeitando rigorosamente o risco máximo de R$ 60,00 por contrato (máximo 6.0 pts no WDO e máximo 300 pts no WIN) e targetPts técnico (>= stopPts, ex: 8 a 14 pts no WDO ou 300 a 600 pts no WIN).',
        '6. NUNCA cite "falta de notícias" ou "falta de drivers macro" como motivo para dar WAIT.',
        '7. Responda EXCLUSIVAMENTE em JSON válido com as chaves:',
        '{"decision":"BUY|SELL|WAIT","probabilityPct":0-100,"confidence":"ALTA|MEDIA|BAIXA","stopPts":6,"targetPts":12,"macroAnalysis":"resumo macro (ou Replay histórico)","newsAnalysis":"resumo notícias (ou Replay histórico)","structureAnalysis":"VWAP/EMA 9-21-200/Frasson ATR/price action","flowAnalysis":"Cumulative Delta/Agressor/Volume","riskAssessment":"riscos/relação risco-retorno","reasoning":"veredito executivo objetivo em português (até 350 chars)"}'
      ].join('\n');

      const res = await this._callOpenAI(
        systemPrompt,
        `Faça a análise institucional completa (Macro + Mercados Globais + Notícias do Dia + Todos os Indicadores + Gráfico) no timeframe ${timeframe} e decida BUY, SELL ou WAIT:\n${JSON.stringify(marketPayload)}`,
        includeChartImage,
        900
      );
      if (!res.ok) return res;

      const parsed = res.parsed;
      const minProb = Number(process.env.OPENAI_MIN_PROBABILITY || 55);
      const decision = String(parsed.decision || 'WAIT').toUpperCase();
      const probabilityPct = Number(parsed.probabilityPct || 0);
      const confidence = String(parsed.confidence || 'BAIXA').toUpperCase();
      const directionAllowed = candidateSide === 'AUTO_DECIDE'
        ? (decision === 'BUY' || decision === 'SELL')
        : (decision === candidateSide);
      const approved = directionAllowed && (decision === 'BUY' || decision === 'SELL') && probabilityPct >= minProb && confidence !== 'BAIXA';

      const isWdo = ativo === 'WDO';
      const maxStopPts = isWdo ? 6.0 : 300;
      const minStopPts = isWdo ? 3.0 : 100;
      const rawStop = Number(parsed.stopPts);
      const stopPts = Number.isFinite(rawStop) && rawStop > 0
        ? Math.max(minStopPts, Math.min(maxStopPts, rawStop))
        : maxStopPts;
      const rawTarget = Number(parsed.targetPts);
      const defaultTarget = isWdo ? 10.0 : 450;
      const targetPts = Number.isFinite(rawTarget) && rawTarget >= stopPts
        ? Math.min(isWdo ? 25.0 : 1000, rawTarget)
        : defaultTarget;

      return {
        ok: true,
        approved,
        decision: approved ? decision : 'WAIT',
        rawDecision: decision,
        probabilityPct,
        confidence,
        stopPts,
        targetPts,
        maxRiskBRL: 60,
        macroAnalysis: String(parsed.macroAnalysis || ''),
        newsAnalysis: String(parsed.newsAnalysis || ''),
        structureAnalysis: String(parsed.structureAnalysis || ''),
        flowAnalysis: String(parsed.flowAnalysis || ''),
        riskAssessment: String(parsed.riskAssessment || ''),
        reasoning: String(parsed.reasoning || 'Sem justificativa.'),
        model: res.model,
        usage: res.usage,
        totalTokensUsed: this.totalTokensUsed,
        totalCalls: this.totalCalls
      };
    } catch (err) {
      return { ok: false, error: err.message };
    } finally {
      this.inFlight = false;
    }
  }

  /**
   * Gestão Ativa de Posição Aberta por IA a cada fechamento de candle
   * Decide: HOLD (aguardar alvo), MOVE_STOP (puxar stop a favor/proteger lucro) ou CLOSE_NOW (zerar imediatamente)
   */
  async analyzeOpenPosition({
    ativo = 'WDO',
    timeframe = 'AUTO',
    position,
    currentPrice,
    platformIndicators = {},
    cumulativeDelta = 0,
    aggressionRatio = 50,
    macroReport = null,
    includeChartImage = true
  }) {
    if (!this.isConfigured() || !position) return { ok: false, error: 'NOT_READY' };
    if (this.inFlight) return { ok: false, error: 'OPENAI_REQUEST_IN_FLIGHT' };
    const now = Date.now();
    if (now - this.lastCallAt < this.minIntervalMs) return { ok: false, error: 'OPENAI_COOLDOWN' };

    this.inFlight = true;
    this.lastCallAt = now;
    try {
      const side = String(position.side || '').toUpperCase();
      const entry = Number(position.entryPrice || currentPrice);
      const profitPts = side === 'BUY' ? (currentPrice - entry) : (entry - currentPrice);
      const payload = {
        ativo,
        timeframe,
        openPosition: {
          side,
          entryPrice: entry,
          currentPrice,
          profitPts: Number(profitPts.toFixed(2)),
          currentStopLoss: position.stopLoss,
          currentTakeProfit: position.takeProfit
        },
        screenIndicators: platformIndicators || {},
        cumulativeDelta,
        aggressionRatio,
        macroAndInternetNews: buildMacroContext(macroReport)
      };

      const systemPrompt = [
        'Você é um GESTOR DE POSIÇÃO INSTITUCIONAL (IA Autônoma) em B3 (WDO/WIN).',
        'Há uma operação ABERTA no gráfico. Analise o macro, notícias do dia, todos os indicadores na tela e o print do gráfico.',
        'Decida uma de três ações:',
        '- HOLD: a tese continua válida; aguardar o alvo.',
        '- MOVE_STOP: a operação já andou a favor; informar newStopPrice (sempre mais favorável que o stop atual, nunca aumentando o risco acima de R$ 60).',
        '- CLOSE_NOW: o fluxo/estrutura/notícia virou claramente contra e devemos zerar imediatamente para proteger capital ou lucro.',
        'Responda EXCLUSIVAMENTE em JSON válido:',
        '{"action":"HOLD|MOVE_STOP|CLOSE_NOW","newStopPrice":null,"reasoning":"justificativa objetiva em português (até 250 chars)"}'
      ].join('\n');

      const res = await this._callOpenAI(
        systemPrompt,
        `Avalie a posição aberta no fechamento do candle (${timeframe}):\n${JSON.stringify(payload)}`,
        includeChartImage,
        350
      );
      if (!res.ok) return res;

      return {
        ok: true,
        action: String(res.parsed.action || 'HOLD').toUpperCase(),
        newStopPrice: res.parsed.newStopPrice != null ? Number(res.parsed.newStopPrice) : null,
        reasoning: String(res.parsed.reasoning || ''),
        model: res.model,
        usage: res.usage,
        totalTokensUsed: this.totalTokensUsed
      };
    } catch (err) {
      return { ok: false, error: err.message };
    } finally {
      this.inFlight = false;
    }
  }
}

module.exports = new OpenAITraderAdvisor();
module.exports.OpenAITraderAdvisor = OpenAITraderAdvisor;
