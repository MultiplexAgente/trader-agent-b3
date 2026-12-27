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
      const candidateSide = color === 'GREEN' ? 'BUY' : (color === 'RED' ? 'SELL' : 'WAIT');

      const marketPayload = {
        ativo,
        timeframe,
        isReplay: Boolean(isReplay),
        triggerReason,
        candleColorTrigger: color,
        candidateSide,
        currentPrice,
        currentCandleOHLC: {
          open: candleData.open || null,
          high: candleData.high || null,
          low: candleData.low || null,
          close: candleData.close || currentPrice
        },
        screenIndicators: {
          vwapDaily: pi.vwapDaily || pi.vwap || null,
          vwapSession: pi.vwapSession || null,
          ema9: pi.ema9 || null,
          ema21: pi.ema21 || null,
          ema200: pi.ema200 || null,
          frassonAtrUpper: pi.atrUpper || null,
          frassonAtrLower: pi.atrLower || null,
          stochRsi: (pi.stochRsi != null && Number(pi.stochRsi) >= 0) ? Number(pi.stochRsi) : null,
          cumulativeDelta,
          aggressionRatio,
          powerMeterBuyPct: pi.powerMeterBuyPct || null,
          powerMeterSellPct: pi.powerMeterSellPct || null,
          financialVolume: pi.financialVolume || null
        },
        macroAndInternetNews: buildMacroContext(macroReport),
        recentLessons: (recentLessons || []).slice(0, 10)
      };

      const modeRule = isReplay
        ? 'ATENÇÃO MODO REPLAY HISTÓRICO: este gráfico é um REPLAY de uma data passada. Portanto, o DXY e as notícias ao vivo de hoje são de outra data e NÃO DEVEM vetar uma boa entrada técnica/de fluxo no gráfico do Replay. Cite o macro/notícias como contexto secundário, mas DECIDA principalmente pela estrutura técnica (VWAP, EMA 9/21/200, Frasson ATR, IFR Estocástico, Price Action no print HD) + Fluxo (Cumulative Delta, Agressor, Volume). Seja objetivo e decisivo: quando houver direção clara e relação risco/retorno favorável (>= 55% de probabilidade), AUTORIZE BUY ou SELL em vez de ficar travado em WAIT.'
        : 'MODO PREGÃO AO VIVO: integre com peso total os 5 pilares (Macro + Mercados Globais + Notícias do Dia + Estrutura Técnica/Vision HD + Fluxo Institucional). Seja objetivo e decisivo: quando houver confluência clara (>= 55% de probabilidade) e bom risco/retorno, AUTORIZE BUY ou SELL.';

      const systemPrompt = [
        'Você é um GESTOR E TRADER INSTITUCIONAL DE ELITE (IA Autônoma) especialista em Mini-Dólar (WDO) e Mini-Índice (WIN) na B3.',
        'Você NÃO é um robô simples de indicadores: você toma decisões profissionais integrando CINCO pilares obrigatórios em QUALQUER timeframe que o operador abrir (1M, 2M, 5M, 15M, Renko, etc.):',
        modeRule,
        'PILAR 1 — MACROECONOMIA & MERCADOS GLOBAIS AO VIVO: analise Selic, PTAX, IPCA, Fed, DXY (Índice Dólar), US 10Y Yield, S&P 500, Nasdaq, Brent, USD/BRL e Ibovespa. No WDO, DXY subindo + US10Y subindo + risco fiscal/aversão a risco favorecem COMPRA; DXY caindo + apetite a risco favorecem VENDA. No WIN é o inverso.',
        'PILAR 2 — NOTÍCIAS DO DIA NA INTERNET & CALENDÁRIO ECONÔMICO: leia TODAS as manchetes reais recebidas (InfoMoney, Valor, Money Times, Investing, IBGE, Fed, Google News). Identifique se há driver macro forte hoje, risco político/fiscal, comunicado do Fed/Copom ou trava de evento.',
        'PILAR 3 — ESTRUTURA TÉCNICA & LEITURA VISUAL DO GRÁFICO (VISION): analise o print de alta resolução e todos os indicadores da tela (VWAP Diária/Sessão, EMA 9/21/200, Frasson ATR, IFR Estocástico, topos/fundos, rompimentos, regiões de liquidez).',
        'PILAR 4 — FLUXO INSTITUCIONAL: Cumulative Delta, Agressor/PowerMeter e Volume Financeiro precisam confirmar a intenção.',
        'PILAR 5 — APRENDIZADO HISTÓRICO: respeite as lições de erros e acertos recentes para não repetir entradas ruins.',
        'Regras operacionais estritas:',
        '1. Em candle VERDE nunca autorize SELL; em candle VERMELHO nunca autorize BUY. Em candle NEUTRAL (fechamento de candle de qualquer timeframe: 1M, 2M, 5M, 15M, etc.), você tem autonomia total para decidir BUY, SELL ou WAIT conforme a confluência completa.',
        '2. Rejeite (WAIT) apenas entradas claramente ruins (lateralidade travada sem direção, compra esticada no topo extremo do Frasson ATR com IFR > 0.85, ou fluxo fortemente contra). Quando a tendência/estrutura + fluxo estiverem favoráveis, EXECUTE (BUY ou SELL) com confiança MEDIA ou ALTA.',
        '3. Defina stopPts respeitando rigorosamente o risco máximo de R$ 60,00 por contrato (máximo 6.0 pts no WDO e máximo 300 pts no WIN) e targetPts técnico (>= stopPts).',
        '4. Responda EXCLUSIVAMENTE em JSON válido com as chaves:',
        '{"decision":"BUY|SELL|WAIT","probabilityPct":0-100,"confidence":"ALTA|MEDIA|BAIXA","stopPts":6,"targetPts":12,"macroAnalysis":"análise do DXY/juros/S&P/PTAX/Selic","newsAnalysis":"impacto das notícias do dia da internet","structureAnalysis":"VWAP/EMA 9-21-200/Frasson ATR/price action","flowAnalysis":"Cumulative Delta/Agressor/Volume","riskAssessment":"riscos/armadilhas/relação risco-retorno","reasoning":"veredito executivo completo em português (até 400 chars)"}'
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
      const directionAllowed = candidateSide === 'WAIT'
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
