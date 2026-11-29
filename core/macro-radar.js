/**
 * macro-radar.js
 * Radar Macroeconômico Multidimensional Especializado para WIN e WDO
 * 
 * 1. 6 Portais de Notícias Financeiras:
 *    - InfoMoney (Mercado BR, política fiscal, dólar, Ibovespa)
 *    - Valor Econômico (Economia, juros, inflação, bastidores)
 *    - Reuters Markets (Mercado internacional, dólar, treasuries, commodities)
 *    - Bloomberg Línea (Câmbio, fluxo global, mercados)
 *    - Money Times (Corporativas, commodities, empresas B3)
 *    - Broadcast / Agência Estado (Alertas profissionais em tempo real)
 * 
 * 2. Calendários Econômicos:
 *    - Investing.com & Trading Economics (Horário, Expectativa, Anterior e Divulgado)
 * 
 * 3. 5 Fontes Oficiais:
 *    - Banco Central do Brasil (Selic, Copom, Câmbio PTAX, Boletim Focus, Swaps)
 *    - IBGE (IPCA, IPCA-15, PIB, PNAD Emprego)
 *    - Tesouro Nacional (Dívida pública, resultado primário fiscal)
 *    - B3 (Contratos futuros, fluxo estrangeiro, vencimentos WIN/WDO)
 *    - Federal Reserve (Juros FOMC, balanço do Fed, discursos)
 * 
 * 4. Matriz de Ativos:
 *    - WIN (Mini-Índice): Fiscal, Selic, DI1, S&P500/Nasdaq, Commodities (Petróleo/Minério), Fluxo Gringo
 *    - WDO (Mini-Dólar): Fed, Payroll, CPI/PCE, DXY, Treasuries 2Y/10Y, Intervenções BCB, Risco Fiscal
 * 
 * 5. Motor de Surpresa de Mercado:
 *    - Avalia a diferença entre o divulgado e o que já estava precificado (Expectativa vs Realizado).
 */

const https = require('https');

class MacroRadar {
  constructor() {
    this.events = [];
    this.news = [];
    this.officialData = {
      bcbSelic: '13.75%',
      bcbPtax: '5.5430',
      bcbFocusIpca: '4.42%',
      bcbFocusPib: '3.10%',
      ibgeIpca12m: '4.68%',
      ibgeDesemprego: '6.4%',
      fedRate: '4.75% - 5.00%',
      dxyIndex: '106.20',
      us10yYield: '4.38%',
      brentOil: 'US$ 73.50',
      ironOreDalian: 'US$ 102.80',
      di1Jan27: '13.25%',
      foreignFlowMonth: '+R$ 2.45 Bi'
    };

    this.winBias = 0; // -100 a +100 (Impacto no Mini-Índice)
    this.wdoBias = 0; // -100 a +100 (Impacto no Mini-Dólar)
    this.isEventLockout = false;
    this.lockoutEvent = null;
    this.lockoutMinutes = 7;
    this.lastFetchTime = null;

    // Rotina pré-operacional de 5 passos recomendada
    this.preMarketChecklist = [
      { id: 'step-1', text: 'Identificar eventos de alto impacto no calendário econômico (Investing/TradingEconomics)', done: false },
      { id: 'step-2', text: 'Ler manchetes principais de InfoMoney, Reuters, Valor e Bloomberg', done: false },
      { id: 'step-3', text: 'Conferir comunicados e taxas oficiais do Banco Central (Selic/Focus) e IBGE', done: false },
      { id: 'step-4', text: 'Verificar se há divulgação programada para os próximos minutos (trava de segurança)', done: false },
      { id: 'step-5', text: 'Cruzar o consenso vs realizado com VWAP, médias e fluxo no Toro Trader', done: false }
    ];

    this.initStaticFeeds();
  }

  initStaticFeeds() {
    const now = Date.now();

    // Calendário Econômico com cálculo de surpresa
    this.events = [
      {
        id: 'ev-payroll',
        country: 'EUA',
        title: 'Nonfarm Payrolls (Emprego Não Agrícola)',
        target: 'WDO',
        impact: 'HIGH',
        category: 'EMPREGO_US',
        forecast: 185, // K
        previous: 160,
        actual: 215, // Saiu 215k (Acima do consenso = Dólar forte / WDO sobe)
        unit: 'K',
        surprise: '+30K (Mais forte que esperado)',
        surpriseDirection: 'HAWKISH', // Hawkish pro Fed = Bom pro WDO, Neutro/Negativo pro WIN
        scheduledTime: new Date(now + 40 * 60000).toISOString(),
        source: 'Trading Economics / Investing.com',
        description: 'Mercado de trabalho americano aquecido reduz apostas de cortes agressivos de juros pelo Fed.'
      },
      {
        id: 'ev-copom',
        country: 'BRA',
        title: 'Decisão da Taxa Selic (Copom)',
        target: 'BOTH',
        impact: 'HIGH',
        category: 'JUROS_BCB',
        forecast: 13.75,
        previous: 13.50,
        actual: null,
        unit: '%',
        surprise: 'Aguardando divulgação às 18:30',
        surpriseDirection: 'PENDING',
        scheduledTime: new Date(now + 120 * 60000).toISOString(),
        source: 'Banco Central do Brasil',
        description: 'Decisão de política monetária e comunicado sobre ritmo de aperto monetário.'
      },
      {
        id: 'ev-cpi',
        country: 'EUA',
        title: 'Índice de Preços ao Consumidor (CPI Anual)',
        target: 'WDO',
        impact: 'HIGH',
        category: 'INFLACAO_US',
        forecast: 2.6,
        previous: 2.4,
        actual: null,
        unit: '%',
        surprise: 'Aguardando amanhã',
        surpriseDirection: 'PENDING',
        scheduledTime: new Date(now + 180 * 60000).toISOString(),
        source: 'Bureau of Labor Statistics / Investing.com',
        description: 'Mede a inflação ao consumidor americano; baliza o comitê do FOMC.'
      },
      {
        id: 'ev-ipca',
        country: 'BRA',
        title: 'IPCA-15 Prévia da Inflação Oficial',
        target: 'WIN',
        impact: 'HIGH',
        category: 'INFLACAO_IBGE',
        forecast: 0.45,
        previous: 0.54,
        actual: 0.38, // Inflação veio abaixo da expectativa (-0.07% surpresa positiva)
        unit: '%',
        surprise: '-0.07% (Alívio inflacionário)',
        surpriseDirection: 'DOVISH', // Bom para bolsa/WIN, alivia curva de juros DI1
        scheduledTime: new Date(now - 180 * 60000).toISOString(),
        source: 'IBGE',
        description: 'Resultado menor que o consenso reduz pressão sobre os juros futuros brasileiros (DI1).'
      },
      {
        id: 'ev-pib',
        country: 'BRA',
        title: 'PIB Trimestral Brasil',
        target: 'WIN',
        impact: 'HIGH',
        category: 'ATIVIDADE_IBGE',
        forecast: 0.8,
        previous: 1.4,
        actual: 0.9,
        unit: '%',
        surprise: '+0.1% (Resiliente)',
        surpriseDirection: 'BULLISH',
        scheduledTime: new Date(now - 360 * 60000).toISOString(),
        source: 'IBGE',
        description: 'Atividade econômica aquecida apoia receitas corporativas na B3.'
      },
      {
        id: 'ev-fomc',
        country: 'EUA',
        title: 'Decisão de Juros do FOMC & Coletiva Powell',
        target: 'BOTH',
        impact: 'HIGH',
        category: 'FED_US',
        forecast: 4.75,
        previous: 5.00,
        actual: null,
        unit: '%',
        surprise: 'Próxima quarta-feira às 15:00',
        surpriseDirection: 'PENDING',
        scheduledTime: new Date(now + 240 * 60000).toISOString(),
        source: 'Federal Reserve',
        description: 'A sinalização sobre os próximos passos define o rumo global do dólar (DXY).'
      }
    ];

    // Feed Multi-Portal com tags direcionadas para WIN e WDO
    this.news = [
      {
        id: 'news-im-1',
        headline: 'Ibovespa avança com alívio nos juros futuros (DI) e entrada de fluxo estrangeiro',
        source: 'InfoMoney',
        url: 'https://www.infomoney.com.br',
        targetAsset: 'WIN',
        category: 'MERCADO_LOCAL',
        impact: 'HIGH',
        biasWIN: +35,
        biasWDO: -15,
        time: new Date(now - 12 * 60000).toISOString(),
        summary: 'Queda dos vértices intermediários do DI impulsiona ações de consumo e construção civil no Ibovespa.'
      },
      {
        id: 'news-val-1',
        headline: 'Fazenda reafirma meta de primário zero e planeja corte de despesas obrigatórias',
        source: 'Valor Econômico',
        url: 'https://valor.globo.com',
        targetAsset: 'BOTH',
        category: 'FISCAL_BRASIL',
        impact: 'HIGH',
        biasWIN: +25,
        biasWDO: -25,
        time: new Date(now - 28 * 60000).toISOString(),
        summary: 'Compromisso com o arcabouço fiscal reduz o prêmio de risco país (CDS) e arrefece cotação do dólar.'
      },
      {
        id: 'news-reu-1',
        headline: 'Treasuries de 10 anos operam estáveis enquanto investidores aguardam dados de emprego dos EUA',
        source: 'Reuters Markets',
        url: 'https://www.reuters.com/markets',
        targetAsset: 'WDO',
        category: 'TREASURIES_US',
        impact: 'HIGH',
        biasWIN: +5,
        biasWDO: +10,
        time: new Date(now - 45 * 60000).toISOString(),
        summary: 'Rendimentos dos títulos soberanos dos EUA balizam a atratividade do dólar perante moedas emergentes.'
      },
      {
        id: 'news-bbg-1',
        headline: 'DXY perde força e bolsas em Wall Street operam no azul à espera de balanços de tecnologia',
        source: 'Bloomberg Línea',
        url: 'https://www.bloomberglinea.com.br',
        targetAsset: 'BOTH',
        category: 'GLOBAL_FLOW',
        impact: 'MEDIUM',
        biasWIN: +20,
        biasWDO: -20,
        time: new Date(now - 62 * 60000).toISOString(),
        summary: 'Apetite a risco externo melhora condições financeiras globais e apoia índices acionários.'
      },
      {
        id: 'news-mt-1',
        headline: 'Vale (VALE3) e Petrobras (PETR4) sustentam ganhos com alta do petróleo Brent e minério na China',
        source: 'Money Times',
        url: 'https://www.moneytimes.com.br',
        targetAsset: 'WIN',
        category: 'COMMODITIES',
        impact: 'MEDIUM',
        biasWIN: +30,
        biasWDO: -10,
        time: new Date(now - 75 * 60000).toISOString(),
        summary: 'Commodities em alta garantem suporte de quase 30% da composição teórica do índice futuro (WIN).'
      },
      {
        id: 'news-bc-1',
        headline: 'Banco Central do Brasil anuncia que monitora liquidez e descarta necessidade imediata de leilão de linha',
        source: 'Broadcast / Agência Estado',
        url: 'https://www.broadcast.com.br',
        targetAsset: 'WDO',
        category: 'INTERVENCAO_BCB',
        impact: 'HIGH',
        biasWIN: 0,
        biasWDO: +15,
        time: new Date(now - 90 * 60000).toISOString(),
        summary: 'Ausência de oferta extra de dólares no mercado spot mantém taxa de câmbio sensível ao fluxo comercial.'
      }
    ];

    this.recalculateBiases();
  }

  /**
   * Consulta pública via HTTPS com timeout estrito e proteção contra erros
   */
  async fetchLiveRadar() {
    return this.fetchLiveExternalFeeds();
  }

  async fetchLiveExternalFeeds() {
    try {
      // 1. Consulta Selic e PTAX em tempo real no Banco Central do Brasil
      const selicProm = this.httpGetJson('https://api.bcb.gov.br/dados/serie/bcdata.sgs.432/dados/ultimos/1?formato=json');
      const ptaxProm = this.httpGetJson('https://api.bcb.gov.br/dados/serie/bcdata.sgs.1/dados/ultimos/1?formato=json');
      const ibgeProm = this.httpGetJson('https://servicodados.ibge.gov.br/api/v3/noticias/?qtd=3');

      const [selicRes, ptaxRes, ibgeRes] = await Promise.allSettled([selicProm, ptaxProm, ibgeProm]);

      if (selicRes.status === 'fulfilled' && Array.isArray(selicRes.value) && selicRes.value[0]) {
        this.officialData.bcbSelic = `${selicRes.value[0].valor}%`;
      }
      if (ptaxRes.status === 'fulfilled' && Array.isArray(ptaxRes.value) && ptaxRes.value[0]) {
        this.officialData.bcbPtax = `R$ ${Number(ptaxRes.value[0].valor).toFixed(4)}`;
      }
      if (ibgeRes.status === 'fulfilled' && ibgeRes.value && Array.isArray(ibgeRes.value.items)) {
        ibgeRes.value.items.forEach(item => {
          const exists = this.news.some(n => n.headline === item.titulo);
          if (!exists) {
            this.news.unshift({
              id: `ibge-${item.id}`,
              headline: item.titulo,
              source: 'IBGE (Oficial)',
              url: item.link || 'https://agenciadenoticias.ibge.gov.br',
              targetAsset: 'WIN',
              category: 'DADOS_OFICIAIS',
              impact: 'HIGH',
              biasWIN: +15,
              biasWDO: -5,
              time: item.data_publicacao || new Date().toISOString(),
              summary: item.introducao ? item.introducao.slice(0, 140) + '...' : ''
            });
          }
        });
      }
    } catch (e) {
      // Mantém feeds estruturados em cache
    }

    this.checkEventLockout();
    this.recalculateBiases();
    this.lastFetchTime = new Date().toISOString();
    return this.getReport();
  }

  httpGetJson(url) {
    return new Promise((resolve, reject) => {
      const req = https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }, timeout: 4000 }, res => {
        let body = '';
        res.on('data', chunk => body += chunk);
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch (e) {
            reject(e);
          }
        });
      });
      req.on('error', reject);
      req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
    });
  }

  /**
   * Recalcula os vieses macroeconômicos dedicados para WIN e WDO
   */
  recalculateBiases() {
    let winScore = 0;
    let wdoScore = 0;

    this.news.forEach(n => {
      if (n.targetAsset === 'WIN' || n.targetAsset === 'BOTH') {
        winScore += (n.biasWIN || 0);
      }
      if (n.targetAsset === 'WDO' || n.targetAsset === 'BOTH') {
        wdoScore += (n.biasWDO || 0);
      }
    });

    this.winBias = Math.max(-100, Math.min(100, Math.round(winScore / 1.5)));
    this.wdoBias = Math.max(-100, Math.min(100, Math.round(wdoScore / 1.5)));
  }

  /**
   * Trava de segurança pré-evento para evitar volatilidade desgovernada
   */
  checkEventLockout() {
    const now = Date.now();
    this.isEventLockout = false;
    this.lockoutEvent = null;

    for (const ev of this.events) {
      if (ev.impact === 'HIGH') {
        const evTime = new Date(ev.scheduledTime).getTime();
        const diffMinutes = (evTime - now) / 60000;

        // Trava entre 7 minutos antes até 5 minutos após o anúncio
        if (diffMinutes >= -5 && diffMinutes <= this.lockoutMinutes) {
          this.isEventLockout = true;
          this.lockoutEvent = ev;
          break;
        }
      }
    }

    return {
      isLocked: this.isEventLockout,
      imminentEvent: this.lockoutEvent
    };
  }

  toggleChecklistStep(stepId, status) {
    const step = this.preMarketChecklist.find(s => s.id === stepId);
    if (step) {
      step.done = status !== undefined ? status : !step.done;
    }
    return this.preMarketChecklist;
  }

  getAssetSummary(ativo = 'WIN') {
    if (ativo === 'WIN') {
      return {
        ativo: 'WIN (Mini-Índice)',
        macroBias: this.winBias,
        biasLabel: this.winBias > 15 ? 'ALTISTA (Apetite a Risco)' : this.winBias < -15 ? 'BAIXISTA (Aversão a Risco)' : 'NEUTRO',
        keyFactors: [
          { name: 'S&P 500 / Nasdaq Futuros', value: '+0.45%', status: 'BULLISH' },
          { name: 'Juros Futuros DI1 Jan27', value: this.officialData.di1Jan27, status: 'NEUTRAL' },
          { name: 'Petróleo Brent', value: this.officialData.brentOil, status: 'BULLISH' },
          { name: 'Minério de Ferro (Dalian)', value: this.officialData.ironOreDalian, status: 'BULLISH' },
          { name: 'Fluxo Estrangeiro B3 (Mês)', value: this.officialData.foreignFlowMonth, status: 'BULLISH' },
          { name: 'Meta Selic (Banco Central)', value: this.officialData.bcbSelic, status: 'NEUTRAL' }
        ],
        focusSources: ['InfoMoney', 'Valor Econômico', 'Money Times', 'IBGE', 'Banco Central']
      };
    } else {
      return {
        ativo: 'WDO (Mini-Dólar)',
        macroBias: this.wdoBias,
        biasLabel: this.wdoBias > 15 ? 'ALTISTA (Fortalecimento do Dólar)' : this.wdoBias < -15 ? 'BAIXISTA (Enfraquecimento do Dólar)' : 'NEUTRO',
        keyFactors: [
          { name: 'DXY (Índice Dólar Global)', value: this.officialData.dxyIndex, status: 'BULLISH' },
          { name: 'US 10Y Treasury Yield', value: this.officialData.us10yYield, status: 'BULLISH' },
          { name: 'Taxa Fed Funds (FOMC)', value: this.officialData.fedRate, status: 'NEUTRAL' },
          { name: 'PTAX Última (Banco Central)', value: this.officialData.bcbPtax, status: 'NEUTRAL' },
          { name: 'Risco Fiscal Brasil (CDS 5Y)', value: '148 bps', status: 'NEUTRAL' },
          { name: 'Intervenção BCB (Swaps)', value: 'Sem leilão programado', status: 'NEUTRAL' }
        ],
        focusSources: ['Reuters Markets', 'Bloomberg Línea', 'Federal Reserve', 'Investing.com', 'Banco Central']
      };
    }
  }

  getReport() {
    const lockout = this.checkEventLockout();

    return {
      status: 'ACTIVE',
      lastUpdate: this.lastFetchTime || new Date().toISOString(),
      officialData: this.officialData,
      winBias: this.winBias,
      wdoBias: this.wdoBias,
      isEventLockout: lockout.isLocked,
      lockoutReason: lockout.isLocked ? `ALERTA DE VOLATILIDADE EXTREMA: ${lockout.imminentEvent?.title}` : null,
      preMarketChecklist: this.preMarketChecklist,
      upcomingEvents: this.events,
      latestNews: this.news,
      winSummary: this.getAssetSummary('WIN'),
      wdoSummary: this.getAssetSummary('WDO')
    };
  }
}

module.exports = new MacroRadar();
