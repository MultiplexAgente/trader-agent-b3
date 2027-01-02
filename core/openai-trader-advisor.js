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
const { INSTITUTIONAL_TRADING_PLAYBOOK } = require('./institutional-trading-playbook');

const ENV_PATH = path.join(__dirname, '..', '.env');
const CHART_SCREENSHOT_PATH = path.join(__dirname, '..', 'screenshots', 'current_toro.png');
const SUPERDOM_SCREENSHOT_PATH = path.join(__dirname, '..', 'screenshots', 'pw_dom_2x.png');
const AI_SELF_LESSONS_PATH = path.join(__dirname, '..', 'data', 'ai-self-lessons.json');
const ACADEMY_KNOWLEDGE_PATH = path.join(__dirname, '..', 'data', 'trading-academy-knowledge.json');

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

  getProvider() {
    loadEnvFile();
    if (
      String(process.env.GEMINI_TRADER_ENABLED || 'true').toLowerCase() !== 'false' &&
      process.env.GEMINI_API_KEY &&
      String(process.env.GEMINI_API_KEY).trim().length > 10
    ) {
      return 'GEMINI';
    }
    if (
      String(process.env.OPENAI_TRADER_ENABLED || 'true').toLowerCase() !== 'false' &&
      process.env.OPENAI_API_KEY &&
      process.env.OPENAI_API_KEY.startsWith('sk-')
    ) {
      return 'OPENAI';
    }
    return null;
  }

  isConfigured() {
    return Boolean(this.getProvider());
  }

  getModel() {
    const provider = this.getProvider();
    if (provider === 'GEMINI') {
      return process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite';
    }
    return process.env.OPENAI_MODEL || 'gpt-5.5';
  }

  loadSelfLessons() {
    try {
      if (fs.existsSync(AI_SELF_LESSONS_PATH)) {
        const arr = JSON.parse(fs.readFileSync(AI_SELF_LESSONS_PATH, 'utf8'));
        return Array.isArray(arr) ? arr : [];
      }
    } catch (_) {}
    return [];
  }

  loadAcademyStats(ativo = 'WDO') {
    try {
      if (!fs.existsSync(ACADEMY_KNOWLEDGE_PATH)) return null;
      const raw = JSON.parse(fs.readFileSync(ACADEMY_KNOWLEDGE_PATH, 'utf8'));
      const a = raw && raw.assets && raw.assets[ativo];
      if (!a) return null;
      const setupsSummary = {};
      for (const [k, v] of Object.entries(a.setups || {})) {
        setupsSummary[k] = {
          status: v.status,
          blindN: v.blindTest30pct?.count || 0,
          blindWinRatePct: v.blindTest30pct?.winRatePct || 0,
          blindPF: v.blindTest30pct?.profitFactor || 0,
          blindExpPts: v.blindTest30pct?.expectancyPts || 0
        };
      }
      return {
        blindTestPeriod: a.blindTestPeriod,
        setupsCertifiedOutOfSample: setupsSummary,
        regimesBlindTest: a.regimesBlindTest || {},
        hoursBlindTest: a.hoursBlindTest || {}
      };
    } catch (_) {
      return null;
    }
  }

  saveSelfLesson(lessonObj) {
    try {
      const list = this.loadSelfLessons();
      list.unshift(lessonObj);
      const trimmed = list.slice(0, 30);
      fs.mkdirSync(path.dirname(AI_SELF_LESSONS_PATH), { recursive: true });
      fs.writeFileSync(AI_SELF_LESSONS_PATH, JSON.stringify(trimmed, null, 2), 'utf8');
    } catch (_) {}
  }

  async _callGemini(systemPrompt, userText, includeChartImage = true, maxTokens = 900) {
    const parts = [{ text: userText }];
    let visionAttached = false;

    if (includeChartImage && process.env.OPENAI_USE_VISION !== 'false' && fs.existsSync(CHART_SCREENSHOT_PATH)) {
      try {
        const stat = fs.statSync(CHART_SCREENSHOT_PATH);
        if (Date.now() - stat.mtimeMs < 20000) {
          const b64 = fs.readFileSync(CHART_SCREENSHOT_PATH).toString('base64');
          parts.push({ inlineData: { mimeType: 'image/png', data: b64 } });
          visionAttached = true;
        }
      } catch (_) {}
    }

    if (includeChartImage && process.env.OPENAI_USE_VISION !== 'false' && fs.existsSync(SUPERDOM_SCREENSHOT_PATH)) {
      try {
        const domStat = fs.statSync(SUPERDOM_SCREENSHOT_PATH);
        if (Date.now() - domStat.mtimeMs < 90000) {
          const domB64 = fs.readFileSync(SUPERDOM_SCREENSHOT_PATH).toString('base64');
          parts.push({ inlineData: { mimeType: 'image/png', data: domB64 } });
        }
      } catch (_) {}
    }

    const primaryModel = this.getModel();
    const fallbackChain = Array.from(new Set([primaryModel, 'gemini-3.1-flash-lite', 'gemini-flash-latest']));
    const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
    const reqBody = {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.15,
        maxOutputTokens: Math.max(maxTokens, 2048),
        responseMimeType: 'application/json'
      }
    };

    let lastErr = 'GEMINI_UNKNOWN_ERROR';
    for (const modelId of fallbackChain) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30000);
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reqBody),
        signal: controller.signal
      });
      clearTimeout(timeout);

      const data = await response.json();
      if (!response.ok) {
        lastErr = (data && data.error && data.error.message) || `GEMINI_HTTP_${response.status}`;
        if (response.status === 503 || response.status === 429 || /high demand|unavailable/i.test(lastErr)) {
          continue;
        }
        return { ok: false, error: lastErr };
      }

      const cand = data && data.candidates && data.candidates[0];
      const rawText = (cand && cand.content && Array.isArray(cand.content.parts))
        ? cand.content.parts.map(p => p.text || '').join('\n').trim()
        : '{}';
      const cleanedText = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      const parsed = JSON.parse(cleanedText || '{}');
      const um = (data && data.usageMetadata) || {};
      const usage = {
        prompt_tokens: Number(um.promptTokenCount || 0),
        completion_tokens: Number(um.candidatesTokenCount || 0),
        total_tokens: Number(um.totalTokenCount || 0)
      };
      this.totalCalls++;
      this.totalTokensUsed += usage.total_tokens;

      return { ok: true, parsed, usage, model: modelId, visionAttached };
    }
    return { ok: false, error: lastErr };
  }

  async _callOpenAI(systemPrompt, userText, includeChartImage = true, maxTokens = 900) {
    if (this.getProvider() === 'GEMINI') {
      return this._callGemini(systemPrompt, userText, includeChartImage, maxTokens);
    }
    const userContent = [{ type: 'text', text: userText }];
    let visionAttached = false;

    if (includeChartImage && process.env.OPENAI_USE_VISION !== 'false' && fs.existsSync(CHART_SCREENSHOT_PATH)) {
      try {
        const stat = fs.statSync(CHART_SCREENSHOT_PATH);
        if (Date.now() - stat.mtimeMs < 20000) {
          const b64 = fs.readFileSync(CHART_SCREENSHOT_PATH).toString('base64');
          userContent.push({
            type: 'image_url',
            image_url: { url: `data:image/png;base64,${b64}`, detail: 'high' }
          });
          visionAttached = true;
        }
      } catch (_) {}
    }

    // Anexa também o print HD do SuperDOM (Book de Ofertas / Price Ladder) se atualizado (< 90s)
    if (includeChartImage && process.env.OPENAI_USE_VISION !== 'false' && fs.existsSync(SUPERDOM_SCREENSHOT_PATH)) {
      try {
        const domStat = fs.statSync(SUPERDOM_SCREENSHOT_PATH);
        if (Date.now() - domStat.mtimeMs < 90000) {
          const domB64 = fs.readFileSync(SUPERDOM_SCREENSHOT_PATH).toString('base64');
          userContent.push({
            type: 'image_url',
            image_url: { url: `data:image/png;base64,${domB64}`, detail: 'high' }
          });
        }
      } catch (_) {}
    }

    const modelId = this.getModel();
    const isGpt5 = /^gpt-5/i.test(modelId);
    const reqBody = {
      model: modelId,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent }
      ]
    };
    if (isGpt5) {
      reqBody.max_completion_tokens = Math.max(maxTokens, 1200);
      reqBody.reasoning_effort = 'low';
    } else {
      reqBody.temperature = 0.15;
      reqBody.max_tokens = maxTokens;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`
      },
      body: JSON.stringify(reqBody),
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

    return { ok: true, parsed, usage, model: data.model || this.getModel(), visionAttached };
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
    recentDeltaChange = 0,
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
      const candidateSide = 'AUTO_DECIDE';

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

      const isWdoAsset = ativo === 'WDO';
      const minFreeAtr = isWdoAsset ? 4.0 : 150;
      const exhaustedAtr = isWdoAsset ? 2.0 : 80;
      const freeUp = (px && atrUp) ? (atrUp - px) : null;
      const freeLo = (px && atrLo) ? (px - atrLo) : null;
      const fmtAtrSpace = (d, label) => {
        if (d === null) return 'N/A';
        if (d >= minFreeAtr) return `ESPAÇO LIVRE SUFICIENTE (+${d.toFixed(2)} pts até ${label} — NÃO está esticado, pode operar!)`;
        if (d <= exhaustedAtr) return `COLADO/EXAUSTO (${d.toFixed(2)} pts até ${label} — evitar perseguição)`;
        return `ESPAÇO MODERADO (+${d.toFixed(2)} pts até ${label})`;
      };

      const dChange = Number.isFinite(Number(recentDeltaChange)) ? Number(recentDeltaChange) : 0;
      const deltaSlopeLabel = dChange > 200
        ? `SUBINDO (+${dChange} — FLUXO RECENTE COMPRADOR!)`
        : (dChange < -200
            ? `CAINDO (${dChange} — FLUXO RECENTE VENDEDOR!)`
            : `ESTÁVEL (${dChange >= 0 ? '+' : ''}${dChange})`);
      const aggrContradictsDelta = (dChange <= -500 && realAggression > 55) || (dChange >= 500 && realAggression < 45);
      const safeFlowSummary = `Inclinação Recente do Delta (últimos candles): ${deltaSlopeLabel} | Saldo Acumulado do Dia (desde 09:00): ${realCumDelta}${realCumDelta < 0 && dChange > 200 ? ' (saldo negativo subindo = fluxo recente comprador)' : (realCumDelta > 0 && dChange < -200 ? ' (saldo positivo caindo = fluxo recente vendedor)' : '')}${aggrContradictsDelta ? ' | Leia também a barra Agressor no rodapé do print HD.' : (realAggression > 0 && realAggression !== 50 ? ` | Agressor: ${realAggression}% Compra vs ${(100 - realAggression).toFixed(0)}% Venda` : '')}`;

      const marketPayload = {
        ativo,
        timeframe,
        isReplay: Boolean(isReplay),
        triggerReason,
        candleColorOcrHint: color,
        allowedDirections: ['BUY', 'SELL', 'WAIT'],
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
          spaceToFrassonAtrUpper: fmtAtrSpace(freeUp, 'ATR Upper'),
          spaceToFrassonAtrLower: fmtAtrSpace(freeLo, 'ATR Lower'),
          flowSummary: safeFlowSummary
        },
        screenIndicators: {
          vwapDaily: vwapD,
          vwapSession: pi.vwapSession || null,
          vwapBands: pi.vwapBands || null,
          ema9,
          ema21,
          ema200,
          frassonAtrUpper: atrUp,
          frassonAtrLower: atrLo,
          stochRsi: (pi.stochRsi != null && Number(pi.stochRsi) >= 0) ? Number(pi.stochRsi) : null,
          cumulativeDelta: realCumDelta,
          recentDeltaChange: dChange,
          aggressionBuyPct: aggrContradictsDelta ? null : realAggression,
          aggressionSellPct: aggrContradictsDelta ? null : Number((100 - realAggression).toFixed(1)),
          financialVolume: pi.financialVolume || null
        },
        superDomBook: (pi.domStructure || (pi.superDomSummary && pi.superDomSummary.available)) ? {
          available: true,
          bidDepthTotal: pi.domBidDepth || (pi.domStructure && pi.domStructure.bidL1L10Total) || 0,
          askDepthTotal: pi.domAskDepth || (pi.domStructure && pi.domStructure.askL1L10Total) || 0,
          bookImbalancePct: pi.domBookImbalancePct ?? (pi.superDomSummary && pi.superDomSummary.bookImbalancePct) ?? null,
          weightedImbalancePct: (pi.domStructure && pi.domStructure.weightedImbalancePct) ?? null,
          spreadPts: pi.domSpreadPts ?? null,
          bidL1L3Total: (pi.domStructure && pi.domStructure.bidL1L3Total) ?? null,
          askL1L3Total: (pi.domStructure && pi.domStructure.askL1L3Total) ?? null,
          nearestBidWall: (pi.domStructure && pi.domStructure.nearestBidWall) || null,
          nearestAskWall: (pi.domStructure && pi.domStructure.nearestAskWall) || null,
          strongestBidLevel: (pi.domStructure && pi.domStructure.strongestBidLevel) || null,
          strongestAskLevel: (pi.domStructure && pi.domStructure.strongestAskLevel) || null
        } : { available: false },
        macroAndInternetNews: isReplay
          ? {
              mode: 'REPLAY_HISTORICO',
              note: 'Este é um Replay de data passada. NÃO use falta de notícias nem DXY de hoje para dar WAIT. Decida pela técnica, fluxo e gráfico HD.'
            }
          : buildMacroContext(macroReport),
        recentLessons: (recentLessons || []).slice(0, 6),
        aiSelfLearnedRules: this.loadSelfLessons().slice(0, 10),
        academyCertifiedStats: this.loadAcademyStats(ativo)
      };

      const modeRule = isReplay
        ? 'MODO REPLAY HISTÓRICO: este gráfico é um REPLAY de data passada. Decida 100% pela Doutrina Institucional (Estrutura Técnica + Pullback na Zona de Valor + Fluxo + Price Action no print HD + suas lições aprendidas).'
        : 'MODO PREGÃO AO VIVO: integre Macro (DXY, US10Y, S&P500, Selic, PTAX) + Notícias da Internet + Doutrina Institucional + Estrutura Técnica/Vision HD + Fluxo. Ausência de notícias fortes é o ambiente NORMAL para operar técnica + fluxo; notícias só vetam quando houver evento extremo contra o trade.';

      const selfLessonsList = this.loadSelfLessons().slice(0, 6);
      const selfLessonsPromptBlock = selfLessonsList.length > 0
        ? [
            '=== CONTEXTO DE LIÇÕES RECENTES (USE PARA REFINAR O TIMING, SEM TRAVAR TODOS OS TRADES EM WAIT) ===',
            ...selfLessonsList.map((l, i) => `${i + 1}. [${l.outcome} ${l.ativo} ${l.side} @ ${l.entryPrice} -> ${l.exitPrice} (${l.pnlPoints} pts)]: ${l.rule}`),
            'Nota: considere essas lições para evitar repetir exatamente o mesmo erro (ex.: comprar muito esticado acima da EMA9), mas NÃO use essas lições como desculpa genérica para dar WAIT quando surgir um setup limpo de tendência, pullback ou retorno à VWAP.'
          ].join('\n')
        : '';

      const systemPrompt = [
        'Você é um TRADER INSTITUCIONAL ATIVO DE MESA PROPRIETÁRIA (IA Autônoma especialista em Mini-Dólar WDO e Mini-Índice WIN na B3).',
        INSTITUTIONAL_TRADING_PLAYBOOK,
        selfLessonsPromptBlock,
        modeRule,
        'DIRETRIZ DE EXECUÇÃO ATIVA (OPERE AS OPORTUNIDADES REAIS — PROIBIDO FICAR TRAVADO EM WAIT INFINITO):',
        '0. SNIPER DE PULLBACK AUTOMÁTICO + PROIBIÇÃO CONTRA-TENDÊNCIA: quando você devolve BUY ou SELL, o robô NUNCA entra no susto nem persegue topo/fundo esticado — ele arma automaticamente o SNIPER na melhor linha estrutural (EMA9, EMA21, VWAP, Ajuste, Suporte/Resistência) e espera o pullback + virada de 40 pts + fluxo alinhado! PORTANTO, NUNCA dê WAIT só porque o preço está esticado longe da EMA9/VWAP: em tendência clara de ALTA (EMA9 > EMA21 + preço > VWAP), DEVOLVA BUY (probabilityPct 72-88, setupType PULLBACK_EMA_VWAP) para o Sniper armar o pullback na EMA9/VWAP; em tendência clara de BAIXA (EMA9 < EMA21 + preço < VWAP), DEVOLVA SELL (probabilityPct 72-88, setupType PULLBACK_EMA_VWAP). É PROIBIDO operar contra-tendência (vender em alta ou comprar em baixa).',
        '1. Seu objetivo é EXECUTAR trades reais sempre que houver vantagem direcional clara. NÃO exija perfeição de 100% dos indicadores nem bloqueie trades porque o preço tocou a banda Frasson ATR ou porque o IFR está em 0.00/1.00.',
        '2. GATILHO DO CANDLE COLORIDO (VERDE/VERMELHO): se o candle atual ou anterior no gráfico estiver pintado de VERDE (gatilho compra) ou VERMELHO (gatilho venda), dê ALTO PESO a esse sinal e EXECUTE na direção dele (probabilityPct 65-88) sempre que o price action / EMAs / fluxo confirmarem a direção ou houver retorno à VWAP com >= 3 pts livres.',
        '3. AUTORIZE BUY (probabilityPct 62-90, confidence ALTA ou MEDIA) em: (a) Tendência de alta / pullback na EMA9, EMA21 ou VWAP; (b) Rompimento limpo de topo/ATR com fluxo comprador; ou (c) Reversão compradora abaixo da VWAP reconquistando EMA9 com >= 3 pts livres até a VWAP.',
        '4. AUTORIZE SELL (probabilityPct 62-90, confidence ALTA ou MEDIA) em: (a) Tendência de baixa / pullback vendedor na EMA9, EMA21 ou VWAP; (b) Perda de EMA9 + EMA21 com candle vendedor/VERMELHO e retorno à VWAP com >= 3 pts livres até a VWAP (mesmo com preço ainda acima da VWAP!); ou (c) Rompimento limpo de fundo/ATR com fluxo vendedor.',
        '5. CONFIANÇA VISUAL NO GRÁFICO HD: se algum número OCR (como EMA9 ou EMA21) divergir da legenda visível no print HD do gráfico, CONFIE SEMPRE nos números legíveis do print HD.',
        '6. Só dê WAIT quando o mercado estiver REALMENTE parado/lateral sem direção (candles pequenos sem rompimento) ou claramente contra a estrutura imediata.',
        '7. Responda EXCLUSIVAMENTE em JSON válido com as chaves:',
        '{"decision":"BUY|SELL|WAIT","probabilityPct":0-100,"confidence":"ALTA|MEDIA|BAIXA","stopPts":6,"targetPts":12,"setupType":"PULLBACK_EMA_VWAP|ROMPIMENTO_LIMPO|FAILED_BREAKOUT|REVERSAO_FLUXO|NONE","selfLessonsChecked":"verificação explícita de que não está repetindo nenhum erro das suas lições acima","macroAnalysis":"resumo macro (ou Replay histórico)","newsAnalysis":"resumo notícias (ou Replay histórico)","structureAnalysis":"VWAP/EMA 9-21-200/Frasson ATR/price action e distância das médias","flowAnalysis":"Cumulative Delta/Agressor/SuperDOM (muralhas de liquidez e desequilíbrio Bid x Ask)","riskAssessment":"obstáculos no gráfico HD e SuperDOM + relação risco-retorno","reasoning":"veredito executivo institucional objetivo em português (até 350 chars)"}'
      ].filter(Boolean).join('\n');

      const res = await this._callOpenAI(
        systemPrompt,
        `Faça a análise institucional completa (Macro + Mercados Globais + Notícias do Dia + Todos os Indicadores + Gráfico) no timeframe ${timeframe} e decida BUY, SELL ou WAIT:\n${JSON.stringify(marketPayload)}`,
        includeChartImage,
        900
      );
      if (!res.ok) return res;

      const parsed = res.parsed;
      const minProb = Math.max(68, Number(process.env.OPENAI_MIN_PROBABILITY || 68));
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
    recentDeltaChange = 0,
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

  /**
   * Auto-Reflexão Pós-Trade da IA (Aprendizado Real):
   * Após cada WIN ou LOSS, o próprio GPT-4o analisa o que funcionou ou falhou naquela entrada
   * e grava uma regra prática em data/ai-self-lessons.json para melhorar as próximas decisões.
   */
  async reflectOnTrade({ ativo = 'WDO', side, entryPrice, exitPrice, pnlPoints, isWin, entryReason = '', entryIndicators = {} }) {
    if (!this.isConfigured()) return null;
    try {
      const prompt = [
        'Você é um Trader Institucional analisando o próprio trade que acabou de encerrar.',
        'Escreva UMA lição prática, curta e acionável (até 180 chars) sobre o que repetir (se WIN) ou o que NÃO fazer de novo (se LOSS), citando localização em relação às médias/VWAP, pullback vs esticado e fluxo.',
        'Responda EXCLUSIVAMENTE em JSON válido:',
        '{"rule":"regra prática objetiva em português","mistakeOrEdge":"causa principal em 1 frase"}'
      ].join('\n');
      const res = await this._callOpenAI(
        prompt,
        `Trade encerrado: ${JSON.stringify({ ativo, side, entryPrice, exitPrice, pnlPoints, outcome: isWin ? 'WIN' : 'LOSS', entryReason, entryIndicators })}`,
        false,
        220
      );
      if (res && res.ok && res.parsed && res.parsed.rule) {
        const lesson = {
          at: new Date().toISOString(),
          ativo,
          side,
          outcome: isWin ? 'WIN' : 'LOSS',
          entryPrice,
          exitPrice,
          pnlPoints,
          rule: String(res.parsed.rule).slice(0, 220),
          mistakeOrEdge: String(res.parsed.mistakeOrEdge || '').slice(0, 180)
        };
        this.saveSelfLesson(lesson);
        return lesson;
      }
    } catch (_) {}
    return null;
  }
}

module.exports = new OpenAITraderAdvisor();
module.exports.OpenAITraderAdvisor = OpenAITraderAdvisor;
