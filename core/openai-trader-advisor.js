/**
 * openai-trader-advisor.js
 * Integração direta com a API do ChatGPT (OpenAI) para análise de mercado B3 (WDO / WIN)
 * com consumo real de tokens, suporte a Vision (gráfico) e aprendizado com erros/acertos.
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

class OpenAITraderAdvisor {
  constructor() {
    this.totalTokensUsed = 0;
    this.totalCalls = 0;
    this.lastCallAt = 0;
    this.minIntervalMs = 4000; // Evita spam duplicado no mesmo segundo
    this.inFlight = false;
  }

  isConfigured() {
    loadEnvFile();
    return Boolean(process.env.OPENAI_API_KEY && process.env.OPENAI_API_KEY.startsWith('sk-'));
  }

  getModel() {
    return process.env.OPENAI_MODEL || 'gpt-4o-mini';
  }

  async analyzeSignal({
    ativo = 'WDO',
    candleColorSignal,
    currentPrice,
    platformIndicators = {},
    cumulativeDelta = 0,
    aggressionRatio = 50,
    recentLessons = [],
    includeChartImage = true
  }) {
    if (!this.isConfigured()) {
      return { ok: false, error: 'OPENAI_API_KEY_NOT_CONFIGURED' };
    }
    if (this.inFlight) {
      return { ok: false, error: 'OPENAI_REQUEST_IN_FLIGHT' };
    }
    const now = Date.now();
    if (now - this.lastCallAt < this.minIntervalMs) {
      return { ok: false, error: 'OPENAI_COOLDOWN' };
    }

    this.inFlight = true;
    this.lastCallAt = now;
    try {
      const pi = platformIndicators || {};
      const color = candleColorSignal && candleColorSignal.color ? candleColorSignal.color : 'NEUTRAL';
      const candidateSide = color === 'GREEN' ? 'BUY' : (color === 'RED' ? 'SELL' : 'WAIT');

      const marketPayload = {
        ativo,
        candleColorTrigger: color,
        candidateSide,
        currentPrice,
        indicators: {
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
        recentLessons: (recentLessons || []).slice(0, 8)
      };

      const systemPrompt = [
        'Você é um trader quantitativo institucional especialista em Mini-Dólar (WDO) e Mini-Índice (WIN) na B3.',
        'Você analisa TODOS os indicadores na tela a CADA fechamento de candle de 2 minutos (VWAP, EMA 9/21/200, Frasson ATR, IFR Estocástico, Cumulative Delta, Agressor, Volume Financeiro e histórico recente de erros/acertos).',
        'O usuário também usa uma regra de coloração: candle VERDE = sinal comprador (BUY), candle VERMELHO = sinal vendedor (SELL), candle NEUTRAL = fechamento normal de candle 2M onde você decide livremente BUY, SELL ou WAIT com base na confluência de todos os indicadores.',
        'Regras rígidas:',
        '1. Em candle VERDE nunca autorize SELL; em candle VERMELHO nunca autorize BUY. Em candle NEUTRAL (fechamento de candle 2M), você pode decidir BUY, SELL ou WAIT conforme a confluência técnica completa.',
        '2. Rejeite (WAIT) entradas tardias/esticadas fora do Frasson ATR, em consolidação sem direção clara ou com fluxo/delta fortemente contra.',
        '3. Leve em conta as lições recentes de erros/acertos para não repetir padrões perdedores.',
        '4. Faça uma ANÁLISE DETALHADA cobrindo: (a) estrutura de preço vs VWAP e EMA 9/21/200, (b) fluxo/Cumulative Delta/Agressor, (c) extensão vs Frasson ATR e IFR Estocástico, (d) risco/armadilha de lateralidade.',
        '5. Defina stopPts (RESPEITANDO o limite máximo de R$ 60: máx 6.0 pts no WDO e máx 300 pts no WIN) e targetPts (alvo técnico >= stopPts).',
        '6. Responda EXCLUSIVAMENTE em JSON válido com as chaves:',
        '{"decision":"BUY|SELL|WAIT","probabilityPct":0-100,"confidence":"ALTA|MEDIA|BAIXA","stopPts":6,"targetPts":12,"structureAnalysis":"...","flowAnalysis":"...","riskAssessment":"...","reasoning":"resumo detalhado em português (até 350 chars)"}'
      ].join('\n');

      const userContent = [
        {
          type: 'text',
          text: `Analise o sinal atual e decida se devemos executar ou aguardar:\n${JSON.stringify(marketPayload)}`
        }
      ];

      // Opcionalmente anexa o print atual do gráfico (Vision) se existir e for recente (< 15s)
      if (includeChartImage && process.env.OPENAI_USE_VISION !== 'false' && fs.existsSync(CHART_SCREENSHOT_PATH)) {
        try {
          const stat = fs.statSync(CHART_SCREENSHOT_PATH);
          if (Date.now() - stat.mtimeMs < 15000) {
            const b64 = fs.readFileSync(CHART_SCREENSHOT_PATH).toString('base64');
            userContent.push({
              type: 'image_url',
              image_url: { url: `data:image/png;base64,${b64}`, detail: 'low' }
            });
          }
        } catch (_) {}
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`
        },
        body: JSON.stringify({
          model: this.getModel(),
          temperature: 0.15,
          max_tokens: 450,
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

      const minProb = Number(process.env.OPENAI_MIN_PROBABILITY || 55);
      const decision = String(parsed.decision || 'WAIT').toUpperCase();
      const probabilityPct = Number(parsed.probabilityPct || 0);
      const confidence = String(parsed.confidence || 'BAIXA').toUpperCase();
      const directionAllowed = candidateSide === 'WAIT'
        ? (decision === 'BUY' || decision === 'SELL')
        : (decision === candidateSide);
      const approved = directionAllowed && (decision === 'BUY' || decision === 'SELL') && probabilityPct >= minProb && confidence !== 'BAIXA';

      // Risco máximo estrito: R$ 60,00 por contrato (WDO máx 6.0 pts | WIN máx 300 pts)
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
        reasoning: String(parsed.reasoning || 'Sem justificativa.'),
        structureAnalysis: String(parsed.structureAnalysis || ''),
        flowAnalysis: String(parsed.flowAnalysis || ''),
        riskAssessment: String(parsed.riskAssessment || ''),
        model: data.model || this.getModel(),
        usage,
        totalTokensUsed: this.totalTokensUsed,
        totalCalls: this.totalCalls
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
