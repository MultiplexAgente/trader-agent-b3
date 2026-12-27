/**
 * macro-radar.js
 * Radar Macroeconômico Multidimensional Especializado para WIN e WDO — Agente Trader B3
 * 
 * ARQUITETURA DE COLETA REAL E AUDITORIA MACROECONÔMICA:
 * 1. Zero dados fictícios: notícias estáticas, horários inventados e cotações falsas eliminados.
 * 2. Fontes Reais com Coleta Verificável:
 *    - Banco Central do Brasil (SGS Selic 432, Ptax 1, IPCA 433)
 *    - IBGE (API de Notícias Oficiais e Agregados IPCA)
 *    - Tesouro Nacional (API do Tesouro Transparente CKAN)
 *    - Federal Reserve (Feed Oficial de Comunicados do Board of Governors)
 *    - InfoMoney (Feed RSS Oficial)
 *    - Money Times (Feed RSS Oficial)
 *    - Valor Econômico (Feed RSS Oficial Globo)
 *    - Investing.com (Feed RSS Oficial de Notícias)
 * 3. Fontes Indisponíveis Documentadas e Monitoradas:
 *    - Trading Economics (HTTP 403 / Cloudflare Anti-Bot)
 *    - Bloomberg Línea (HTTP 404 / Feeds abertos descontinuados)
 *    - Reuters (HTTP 404 / Feeds abertos descontinuados)
 *    - Broadcast / Agência Estado (Terminal proprietário fechado)
 *    - B3 (Sem API pública aberta sem autenticação e certificado)
 * 4. Motor de Surpresa Econômica: Comparação rigorosa entre consenso, divulgado, anterior e revisões.
 * 5. Matriz de Impacto Dedicada: Análise separada para WIN (Mini-Índice) e WDO (Mini-Dólar).
 * 6. Trava de Volatilidade: Bloqueio temporário somente com base em eventos reais confirmados.
 * 7. Aprendizado Pós-Evento: Registro persistente em data/macro-learning-log.json sem vazamento futuro.
 */

const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');

class MacroRadar {
  constructor() {
    this.learningLogPath = path.join(__dirname, '..', 'data', 'macro-learning-log.json');
    this.news = [];
    this.events = [];
    this.officialData = {
      bcbSelic: null,
      bcbPtax: null,
      bcbIpca: null,
      ibgeIpcaRecente: null,
      tesouroStatus: null,
      fedComunicadoRecente: null,
      lastUpdated: null
    };
    this.globalQuotes = {
      dxy: null,
      us10y: null,
      sp500: null,
      nasdaq: null,
      brent: null,
      usdBrl: null,
      ibov: null,
      lastUpdated: null
    };

    this.winBias = 0; // -100 a +100
    this.wdoBias = 0; // -100 a +100
    this.confidenceScore = 0; // 0.0 a 1.0
    this.dataSufficiency = 'DADOS_INSUFICIENTES';

    this.isEventLockout = false;
    this.lockoutEvent = null;
    this.lockoutPreMinutes = 7;
    this.lockoutPostMinutes = 5;

    // Catálogo e Monitor de Integridade por Fonte
    this.sourcesHealth = {
      bcb_selic: { name: 'Banco Central - Selic (SGS 432)', category: 'OFICIAL', url: 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.432/dados/ultimos/1?formato=json', status: 'UNCHECKED', lastAttempt: null, lastSuccess: null, lastHttpCode: null, lastError: null, itemsCollected: 0, dataAgeMinutes: null },
      bcb_ptax: { name: 'Banco Central - PTAX (SGS 1)', category: 'OFICIAL', url: 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.1/dados/ultimos/1?formato=json', status: 'UNCHECKED', lastAttempt: null, lastSuccess: null, lastHttpCode: null, lastError: null, itemsCollected: 0, dataAgeMinutes: null },
      bcb_ipca: { name: 'Banco Central - IPCA (SGS 433)', category: 'OFICIAL', url: 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados/ultimos/1?formato=json', status: 'UNCHECKED', lastAttempt: null, lastSuccess: null, lastHttpCode: null, lastError: null, itemsCollected: 0, dataAgeMinutes: null },
      ibge_noticias: { name: 'IBGE - Agência de Notícias', category: 'OFICIAL', url: 'https://servicodados.ibge.gov.br/api/v3/noticias/?qtd=10', status: 'UNCHECKED', lastAttempt: null, lastSuccess: null, lastHttpCode: null, lastError: null, itemsCollected: 0, dataAgeMinutes: null },
      ibge_agregados: { name: 'IBGE - Série IPCA Agregados', category: 'OFICIAL', url: 'https://servicodados.ibge.gov.br/api/v3/agregados/7060/periodos/-1/variaveis/63?localidades=N1[all]', status: 'UNCHECKED', lastAttempt: null, lastSuccess: null, lastHttpCode: null, lastError: null, itemsCollected: 0, dataAgeMinutes: null },
      tesouro_transparente: { name: 'Tesouro Nacional (CKAN)', category: 'OFICIAL', url: 'https://www.tesourotransparente.gov.br/ckan/api/3/action/package_search?q=divida&rows=1', status: 'UNCHECKED', lastAttempt: null, lastSuccess: null, lastHttpCode: null, lastError: null, itemsCollected: 0, dataAgeMinutes: null },
      federal_reserve: { name: 'Federal Reserve - Press Releases', category: 'OFICIAL', url: 'https://www.federalreserve.gov/feeds/press_all.xml', status: 'UNCHECKED', lastAttempt: null, lastSuccess: null, lastHttpCode: null, lastError: null, itemsCollected: 0, dataAgeMinutes: null },
      infomoney_rss: { name: 'InfoMoney - RSS Mercado', category: 'PORTAL', url: 'https://www.infomoney.com.br/feed/', status: 'UNCHECKED', lastAttempt: null, lastSuccess: null, lastHttpCode: null, lastError: null, itemsCollected: 0, dataAgeMinutes: null },
      moneytimes_rss: { name: 'Money Times - RSS Geral', category: 'PORTAL', url: 'https://www.moneytimes.com.br/feed/', status: 'UNCHECKED', lastAttempt: null, lastSuccess: null, lastHttpCode: null, lastError: null, itemsCollected: 0, dataAgeMinutes: null },
      valor_economico: { name: 'Valor Econômico - RSS Globo', category: 'PORTAL', url: 'https://pox.globo.com/rss/valor', status: 'UNCHECKED', lastAttempt: null, lastSuccess: null, lastHttpCode: null, lastError: null, itemsCollected: 0, dataAgeMinutes: null },
      investing_rss: { name: 'Investing.com - RSS Notícias', category: 'PORTAL', url: 'https://br.investing.com/rss/news_25.rss', status: 'UNCHECKED', lastAttempt: null, lastSuccess: null, lastHttpCode: null, lastError: null, itemsCollected: 0, dataAgeMinutes: null },
      trading_economics: { name: 'Trading Economics', category: 'CALENDARIO', url: 'https://tradingeconomics.com/rss/news.aspx', status: 'INDISPONIVEL', lastAttempt: null, lastSuccess: null, lastHttpCode: 403, lastError: 'Bloqueado por Cloudflare Anti-Bot (requer chave corporativa paga)', itemsCollected: 0, dataAgeMinutes: null },
      bloomberg_linea: { name: 'Bloomberg Línea', category: 'PORTAL', url: 'https://www.bloomberglinea.com.br/feed/', status: 'INDISPONIVEL', lastAttempt: null, lastSuccess: null, lastHttpCode: 404, lastError: 'Feeds RSS públicos abertos descontinuados pela Bloomberg Línea', itemsCollected: 0, dataAgeMinutes: null },
      reuters_markets: { name: 'Reuters Markets', category: 'PORTAL', url: 'https://reutersagency.com/feed/?best-topics=business-finance', status: 'INDISPONIVEL', lastAttempt: null, lastSuccess: null, lastHttpCode: 404, lastError: 'Feeds RSS públicos abertos descontinuados / fechados sob paywall', itemsCollected: 0, dataAgeMinutes: null },
      broadcast_estado: { name: 'Broadcast / Agência Estado', category: 'PORTAL', url: 'https://www.broadcast.com.br', status: 'INDISPONIVEL', lastAttempt: null, lastSuccess: null, lastHttpCode: null, lastError: 'Terminal financeiro corporativo proprietário (requer credencial paga)', itemsCollected: 0, dataAgeMinutes: null },
      b3_oficial: { name: 'B3 - Brasil, Bolsa, Balcão', category: 'OFICIAL', url: 'https://www.b3.com.br', status: 'INDISPONIVEL', lastAttempt: null, lastSuccess: null, lastHttpCode: null, lastError: 'API restrita; sem acesso público anônimo sem certificado digital', itemsCollected: 0, dataAgeMinutes: null }
    };

    // Checklist Operacional Pré-Pregão
    this.preMarketChecklist = [
      { id: 'step-1', text: 'Verificar status de conectividade das fontes oficiais (BCB, IBGE, Tesouro, Fed)', done: false },
      { id: 'step-2', text: 'Conferir manchetes coletadas em tempo real nos portais (InfoMoney, Valor, Money Times)', done: false },
      { id: 'step-3', text: 'Checar se há eventos reais programados na janela de volatilidade (trava de segurança)', done: false },
      { id: 'step-4', text: 'Examinar divergências de fluxo entre WIN e WDO antes da abertura', done: false },
      { id: 'step-5', text: 'Confirmar que a probabilidade calibrada fora da amostra atende ao limiar de 55%', done: false }
    ];
  }

  /**
   * Executa requisição HTTP/HTTPS com timeout estrito e rastreamento de integridade
   */
  httpGet(url, timeoutMs = 4500) {
    return new Promise((resolve, reject) => {
      const client = url.startsWith('https') ? https : http;
      const headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept': 'application/json, application/xml, text/xml, */*'
      };

      const req = client.get(url, { headers, timeout: timeoutMs }, res => {
        let body = '';
        res.on('data', chunk => body += chunk);
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            body
          });
        });
      });

      req.on('error', err => reject(err));
      req.on('timeout', () => {
        req.destroy();
        reject(new Error(`Timeout de ${timeoutMs}ms excedido para ${url}`));
      });
    });
  }

  /**
   * Parser XML/RSS leve e resiliente para extração de feeds
   */
  parseRss(xmlText, sourceName, defaultTarget = 'BOTH') {
    if (!xmlText || typeof xmlText !== 'string') return [];
    const items = [];
    const itemMatches = xmlText.match(/<item[\s\S]*?<\/item>/gi) || [];

    for (const itemXml of itemMatches) {
      const titleMatch = itemXml.match(/<title><!\[CDATA\[(.*?)\]\]><\/title>/i) || itemXml.match(/<title>(.*?)<\/title>/i);
      const linkMatch = itemXml.match(/<link><!\[CDATA\[(.*?)\]\]><\/link>/i) || itemXml.match(/<link>(.*?)<\/link>/i);
      const dateMatch = itemXml.match(/<pubDate><!\[CDATA\[(.*?)\]\]><\/pubDate>/i) || itemXml.match(/<pubDate>(.*?)<\/pubDate>/i);
      const descMatch = itemXml.match(/<description><!\[CDATA\[(.*?)\]\]><\/description>/i) || itemXml.match(/<description>(.*?)<\/description>/i);

      if (titleMatch) {
        const headline = titleMatch[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim();
        const url = linkMatch ? linkMatch[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : '';
        const rawDate = dateMatch ? dateMatch[1].trim() : null;
        let pubDateIso = new Date().toISOString();
        if (rawDate && !isNaN(new Date(rawDate).getTime())) {
          pubDateIso = new Date(rawDate).toISOString();
        }

        const summary = descMatch
          ? descMatch[1].replace(/<[^>]+>/g, '').replace(/<!\[CDATA\[|\]\]>/g, '').trim().slice(0, 180)
          : '';

        items.push({
          id: `${sourceName.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${Buffer.from(headline.slice(0, 30)).toString('hex')}`,
          headline,
          source: sourceName,
          url,
          pubDate: pubDateIso,
          collectedAt: new Date().toISOString(),
          summary,
          targetAsset: defaultTarget
        });
      }
    }

    return items;
  }

  /**
   * Coleta dados reais do Banco Central do Brasil (Selic, PTAX, IPCA)
   */
  async fetchBcbData() {
    const fetchSerie = async (sourceId, serieCode, formatter) => {
      const src = this.sourcesHealth[sourceId];
      src.lastAttempt = new Date().toISOString();
      try {
        const res = await this.httpGet(src.url, 4000);
        src.lastHttpCode = res.statusCode;
        if (res.statusCode === 200) {
          const data = JSON.parse(res.body);
          if (Array.isArray(data) && data[0]) {
            src.status = 'ONLINE';
            src.lastSuccess = new Date().toISOString();
            src.lastError = null;
            src.itemsCollected = 1;
            formatter(data[0]);
            return true;
          }
        }
        src.status = 'DEGRADED';
        src.lastError = `Status inesperado: ${res.statusCode}`;
      } catch (err) {
        src.status = 'OFFLINE';
        src.lastError = err.message;
      }
      return false;
    };

    await Promise.allSettled([
      fetchSerie('bcb_selic', 432, item => {
        this.officialData.bcbSelic = `${Number(item.valor).toFixed(2)}%`;
      }),
      fetchSerie('bcb_ptax', 1, item => {
        this.officialData.bcbPtax = `R$ ${Number(item.valor).toFixed(4)}`;
      }),
      fetchSerie('bcb_ipca', 433, item => {
        this.officialData.bcbIpca = `${Number(item.valor).toFixed(2)}%`;
      })
    ]);
  }

  /**
   * Coleta notícias oficiais e dados agregados do IBGE
   */
  async fetchIbgeData() {
    const srcNews = this.sourcesHealth.ibge_noticias;
    srcNews.lastAttempt = new Date().toISOString();
    try {
      const res = await this.httpGet(srcNews.url, 4000);
      srcNews.lastHttpCode = res.statusCode;
      if (res.statusCode === 200) {
        const data = JSON.parse(res.body);
        if (data && Array.isArray(data.items)) {
          srcNews.status = 'ONLINE';
          srcNews.lastSuccess = new Date().toISOString();
          srcNews.lastError = null;
          srcNews.itemsCollected = data.items.length;

          const ibgeNews = data.items.map(item => {
            let pubIso = new Date().toISOString();
            if (item.data_publicacao) {
              const parsed = new Date(item.data_publicacao);
              if (!isNaN(parsed.getTime())) pubIso = parsed.toISOString();
            }
            return {
              id: `ibge_${item.id}`,
              headline: item.titulo,
              source: 'IBGE (Oficial)',
              url: item.link || 'https://agenciadenoticias.ibge.gov.br',
              pubDate: pubIso,
              collectedAt: new Date().toISOString(),
              summary: item.introducao ? item.introducao.slice(0, 160) + '...' : '',
              targetAsset: 'WIN'
            };
          });

          this.mergeNews(ibgeNews);
        }
      } else {
        srcNews.status = 'DEGRADED';
        srcNews.lastError = `Status HTTP ${res.statusCode}`;
      }
    } catch (err) {
      srcNews.status = 'OFFLINE';
      srcNews.lastError = err.message;
    }

    const srcAgg = this.sourcesHealth.ibge_agregados;
    srcAgg.lastAttempt = new Date().toISOString();
    try {
      const resAgg = await this.httpGet(srcAgg.url, 4000);
      srcAgg.lastHttpCode = resAgg.statusCode;
      if (resAgg.statusCode === 200) {
        const aggData = JSON.parse(resAgg.body);
        srcAgg.status = 'ONLINE';
        srcAgg.lastSuccess = new Date().toISOString();
        srcAgg.lastError = null;
        srcAgg.itemsCollected = 1;
        if (aggData[0] && aggData[0].resultados && aggData[0].resultados[0]) {
          const series = aggData[0].resultados[0].series;
          if (series && series[0] && series[0].serie) {
            const periods = Object.keys(series[0].serie);
            const lastPeriod = periods[periods.length - 1];
            this.officialData.ibgeIpcaRecente = `${series[0].serie[lastPeriod]}% (${lastPeriod})`;
          }
        }
      } else {
        srcAgg.status = 'DEGRADED';
        srcAgg.lastError = `Status HTTP ${resAgg.statusCode}`;
      }
    } catch (err) {
      srcAgg.status = 'OFFLINE';
      srcAgg.lastError = err.message;
    }
  }

  /**
   * Coleta dados da API pública do Tesouro Transparente (CKAN)
   */
  async fetchTesouroData() {
    const src = this.sourcesHealth.tesouro_transparente;
    src.lastAttempt = new Date().toISOString();
    try {
      const res = await this.httpGet(src.url, 4000);
      src.lastHttpCode = res.statusCode;
      if (res.statusCode === 200) {
        const data = JSON.parse(res.body);
        if (data && data.success) {
          src.status = 'ONLINE';
          src.lastSuccess = new Date().toISOString();
          src.lastError = null;
          src.itemsCollected = data.result?.count || 1;
          this.officialData.tesouroStatus = 'Disponível (API CKAN Ativa)';
          return;
        }
      }
      src.status = 'DEGRADED';
      src.lastError = `Status HTTP ${res.statusCode}`;
    } catch (err) {
      src.status = 'OFFLINE';
      src.lastError = err.message;
    }
  }

  /**
   * Coleta comunicados de imprensa do Federal Reserve Board
   */
  async fetchFedData() {
    const src = this.sourcesHealth.federal_reserve;
    src.lastAttempt = new Date().toISOString();
    try {
      const res = await this.httpGet(src.url, 4500);
      src.lastHttpCode = res.statusCode;
      if (res.statusCode === 200) {
        const items = this.parseRss(res.body, 'Federal Reserve (Oficial)', 'WDO');
        src.status = 'ONLINE';
        src.lastSuccess = new Date().toISOString();
        src.lastError = null;
        src.itemsCollected = items.length;
        if (items.length > 0) {
          this.officialData.fedComunicadoRecente = items[0].headline;
          this.mergeNews(items.slice(0, 5));
        }
        return;
      }
      src.status = 'DEGRADED';
      src.lastError = `Status HTTP ${res.statusCode}`;
    } catch (err) {
      src.status = 'OFFLINE';
      src.lastError = err.message;
    }
  }

  /**
   * Coleta feed RSS do portal InfoMoney
   */
  async fetchInfoMoneyRss() {
    const src = this.sourcesHealth.infomoney_rss;
    src.lastAttempt = new Date().toISOString();
    try {
      const res = await this.httpGet(src.url, 4500);
      src.lastHttpCode = res.statusCode;
      if (res.statusCode === 200) {
        const items = this.parseRss(res.body, 'InfoMoney', 'WIN');
        src.status = 'ONLINE';
        src.lastSuccess = new Date().toISOString();
        src.lastError = null;
        src.itemsCollected = items.length;
        this.mergeNews(items.slice(0, 8));
        return;
      }
      src.status = 'DEGRADED';
      src.lastError = `Status HTTP ${res.statusCode}`;
    } catch (err) {
      src.status = 'OFFLINE';
      src.lastError = err.message;
    }
  }

  /**
   * Coleta feed RSS do portal Money Times
   */
  async fetchMoneyTimesRss() {
    const src = this.sourcesHealth.moneytimes_rss;
    src.lastAttempt = new Date().toISOString();
    try {
      const res = await this.httpGet(src.url, 4500);
      src.lastHttpCode = res.statusCode;
      if (res.statusCode === 200) {
        const items = this.parseRss(res.body, 'Money Times', 'WIN');
        src.status = 'ONLINE';
        src.lastSuccess = new Date().toISOString();
        src.lastError = null;
        src.itemsCollected = items.length;
        this.mergeNews(items.slice(0, 8));
        return;
      }
      src.status = 'DEGRADED';
      src.lastError = `Status HTTP ${res.statusCode}`;
    } catch (err) {
      src.status = 'OFFLINE';
      src.lastError = err.message;
    }
  }

  /**
   * Coleta feed RSS do portal Valor Econômico
   */
  async fetchValorRss() {
    const src = this.sourcesHealth.valor_economico;
    src.lastAttempt = new Date().toISOString();
    try {
      const res = await this.httpGet(src.url, 4500);
      src.lastHttpCode = res.statusCode;
      if (res.statusCode === 200) {
        const items = this.parseRss(res.body, 'Valor Econômico', 'BOTH');
        src.status = 'ONLINE';
        src.lastSuccess = new Date().toISOString();
        src.lastError = null;
        src.itemsCollected = items.length;
        this.mergeNews(items.slice(0, 8));
        return;
      }
      src.status = 'DEGRADED';
      src.lastError = `Status HTTP ${res.statusCode}`;
    } catch (err) {
      src.status = 'OFFLINE';
      src.lastError = err.message;
    }
  }

  /**
   * Coleta feed RSS do portal Investing.com
   */
  async fetchInvestingRss() {
    const src = this.sourcesHealth.investing_rss;
    src.lastAttempt = new Date().toISOString();
    try {
      const res = await this.httpGet(src.url, 4500);
      src.lastHttpCode = res.statusCode;
      if (res.statusCode === 200) {
        const items = this.parseRss(res.body, 'Investing.com', 'BOTH');
        src.status = 'ONLINE';
        src.lastSuccess = new Date().toISOString();
        src.lastError = null;
        src.itemsCollected = items.length;
        this.mergeNews(items.slice(0, 8));
        return;
      }
      src.status = 'DEGRADED';
      src.lastError = `Status HTTP ${res.statusCode}`;
    } catch (err) {
      src.status = 'OFFLINE';
      src.lastError = err.message;
    }
  }

  /**
   * Mescla e deduplica notícias preservando o timestamp de publicação original
   */
  mergeNews(newItems) {
    if (!Array.isArray(newItems) || newItems.length === 0) return;
    const existingUrls = new Set(this.news.map(n => n.url));
    const existingTitles = new Set(this.news.map(n => n.headline.trim().toLowerCase()));

    for (const item of newItems) {
      const normTitle = item.headline.trim().toLowerCase();
      if (!existingUrls.has(item.url) && !existingTitles.has(normTitle)) {
        this.news.unshift(item);
        existingUrls.add(item.url);
        existingTitles.add(normTitle);
      }
    }

    // Ordenação cronológica rigorosa decrescente pela data real de publicação
    this.news.sort((a, b) => new Date(b.pubDate) - new Date(a.pubDate));
    if (this.news.length > 50) {
      this.news = this.news.slice(0, 50);
    }
  }

  /**
   * MOTOR DE SURPRESA ECONÔMICA
   * Compara consenso, realizado, anterior e revisões com interpretação por categoria
   */
  calculateSurprise(event) {
    const {
      indicatorId = 'GERAL',
      title = '',
      country = 'BRA',
      forecast = null,
      actual = null,
      previous = null,
      revised = null,
      unit = '%'
    } = event;

    // 1. Estado Pendente
    if (actual === null || actual === undefined) {
      return {
        status: 'PENDENTE',
        difference: null,
        surpriseDirection: 'PENDING',
        winImpact: 'NEUTRAL',
        wdoImpact: 'NEUTRAL',
        explanation: 'Aguardando publicação do resultado oficial.'
      };
    }

    // 2. Estado de Consenso Indisponível
    if (forecast === null || forecast === undefined) {
      return {
        status: 'INDISPONIVEL',
        difference: null,
        surpriseDirection: 'NEUTRAL',
        winImpact: 'NEUTRAL',
        wdoImpact: 'NEUTRAL',
        explanation: 'Consenso/expectativa de mercado não informada para o indicador.'
      };
    }

    const difference = Math.round((actual - forecast) * 1000) / 1000;
    const isRevision = revised !== null && revised !== undefined && revised !== previous;
    const tolerance = 0.01;

    let status = 'EM_LINHA';
    let surpriseDirection = 'NEUTRAL';
    let winImpact = 'NEUTRAL';
    let wdoImpact = 'NEUTRAL';
    let explanation = '';

    if (Math.abs(difference) <= tolerance) {
      status = 'EM_LINHA';
      surpriseDirection = 'NEUTRAL';
      explanation = `Resultado (${actual}${unit}) veio exatamente em linha com o consenso (${forecast}${unit}).`;
    } else if (difference > tolerance) {
      status = 'SURPRESA_POSITIVA';
    } else {
      status = 'SURPRESA_NEGATIVA';
    }

    // Interpretação pela natureza do indicador e canais de transmissão
    const lowerTitle = title.toLowerCase();

    // A. Inflação (IPCA, CPI, PCE, IGP-M)
    if (lowerTitle.includes('ipca') || lowerTitle.includes('cpi') || lowerTitle.includes('pce') || lowerTitle.includes('inflação')) {
      if (difference > tolerance) {
        surpriseDirection = 'HAWKISH';
        winImpact = 'BEARISH'; // Inflação acima do esperado pressiona juros e derruba bolsa
        wdoImpact = country === 'EUA' ? 'BULLISH' : 'NEUTRAL'; // CPI alto nos EUA fortalece o dólar global
        explanation = `Inflação (${actual}${unit}) superou consenso (${forecast}${unit}) em +${difference}${unit}. Pressão altista na curva de juros.`;
      } else if (difference < -tolerance) {
        surpriseDirection = 'DOVISH';
        winImpact = 'BULLISH'; // Alívio inflacionário estimula corte de juros e alta na bolsa
        wdoImpact = country === 'EUA' ? 'BEARISH' : 'BEARISH'; // Menor inflação alivia o câmbio
        explanation = `Inflação (${actual}${unit}) veio abaixo do consenso (${forecast}${unit}) em ${difference}${unit}. Alívio na curva de juros futuros.`;
      }
    }
    // B. Emprego e Mercado de Trabalho (Payroll, Caged, Desemprego)
    else if (lowerTitle.includes('payroll') || lowerTitle.includes('emprego') || lowerTitle.includes('desemprego')) {
      if (lowerTitle.includes('desemprego')) {
        // Desemprego menor = mercado aquecido
        if (difference < -tolerance) {
          surpriseDirection = 'HAWKISH';
          winImpact = 'BULLISH';
          wdoImpact = 'BULLISH';
          explanation = `Taxa de desemprego (${actual}${unit}) menor que o esperado (${forecast}${unit}) sinaliza economia aquecida.`;
        }
      } else {
        // Vagas / Payroll
        if (difference > tolerance) {
          surpriseDirection = 'HAWKISH';
          winImpact = 'NEUTRAL';
          wdoImpact = 'BULLISH'; // Payroll forte nos EUA fortalece o dólar global (DXY)
          explanation = `Criação de vagas (${actual}${unit}) acima da expectativa (${forecast}${unit}). Dólar se fortalece globalmente.`;
        } else if (difference < -tolerance) {
          surpriseDirection = 'DOVISH';
          winImpact = 'NEUTRAL';
          wdoImpact = 'BEARISH';
          explanation = `Criação de vagas (${actual}${unit}) abaixo do esperado. Redução na pressão sobre o dólar.`;
        }
      }
    }
    // C. Atividade Econômica e PIB
    else if (lowerTitle.includes('pib') || lowerTitle.includes('ibc-br') || lowerTitle.includes('produção')) {
      if (difference > tolerance) {
        surpriseDirection = 'BULLISH';
        winImpact = 'BULLISH';
        wdoImpact = 'BEARISH';
        explanation = `Atividade econômica (${actual}${unit}) resiliente impulsiona expectativas de receitas corporativas.`;
      } else if (difference < -tolerance) {
        surpriseDirection = 'BEARISH';
        winImpact = 'BEARISH';
        wdoImpact = 'BULLISH';
        explanation = `Atividade econômica (${actual}${unit}) frustrou projeções, apontando desaceleração.`;
      }
    }
    // D. Decisão de Juros (Copom, FOMC)
    else if (lowerTitle.includes('selic') || lowerTitle.includes('copom') || lowerTitle.includes('fed') || lowerTitle.includes('fomc')) {
      if (difference > tolerance) {
        surpriseDirection = 'HAWKISH';
        winImpact = 'BEARISH';
        wdoImpact = country === 'EUA' ? 'BULLISH' : 'BEARISH';
        explanation = `Aperto monetário maior que o precificado. Encarece custo de capital.`;
      } else if (difference < -tolerance) {
        surpriseDirection = 'DOVISH';
        winImpact = 'BULLISH';
        wdoImpact = country === 'EUA' ? 'BEARISH' : 'BULLISH';
        explanation = `Ritmo de juros mais brando que o esperado pelo mercado.`;
      }
    } else {
      explanation = `Variação de ${difference > 0 ? '+' : ''}${difference}${unit} frente ao consenso (${forecast}${unit}).`;
    }

    if (isRevision) {
      explanation += ` [Dado anterior revisado de ${previous} para ${revised}].`;
    }

    return {
      status,
      difference,
      isRevision,
      surpriseDirection,
      winImpact,
      wdoImpact,
      explanation
    };
  }

  /**
   * MATRIZ DE IMPACTO DEDICADA PARA WIN E WDO COM DECAIMENTO TEMPORAL E DIVERGÊNCIA
   */
  recalculateBiases() {
    if (!this.news || this.news.length === 0) {
      this.winBias = 0;
      this.wdoBias = 0;
      this.confidenceScore = 0;
      this.dataSufficiency = 'DADOS_INSUFICIENTES';
      return;
    }

    const now = Date.now();
    let winPositive = 0;
    let winNegative = 0;
    let wdoPositive = 0;
    let wdoNegative = 0;
    let validArticlesCount = 0;

    // Regras de transmissão semântica
    const winKeywordsBullish = ['alta', 'avança', 'rali', 'corte de gastos', 'primário zero', 'queda do di', 'alívio na inflação', 'alta do petróleo', 'minério sobe', 'entrada de fluxo', 'apetite a risco'];
    const winKeywordsBearish = ['queda', 'recua', 'tombo', 'risco fiscal', 'déficit', 'inflação acelera', 'alta dos juros', 'alta do di', 'petróleo despenca', 'minério cai', 'fuga de capital', 'aversão a risco'];

    const wdoKeywordsBullish = ['dólar sobe', 'dólar avança', 'alta da moeda', 'dxy sobe', 'payroll forte', 'fed hawkish', 'inflação nos eua sobe', 'treasuries sobem', 'tensão fiscal', 'pressão cambial'];
    const wdoKeywordsBearish = ['dólar cai', 'dólar recua', 'queda da moeda', 'dxy cai', 'payroll fraco', 'fed dovish', 'inflação nos eua arrefece', 'alívio cambial', 'leilão do bcb', 'intervenção do bcb'];

    for (const item of this.news) {
      const pubTime = new Date(item.pubDate).getTime();
      const ageHours = (now - pubTime) / 3600000;

      // Descarte de notícias com mais de 24 horas
      if (ageHours > 24 || ageHours < -1) continue;

      // Fator de decaimento temporal: meia-vida de 4 horas
      const temporalWeight = Math.exp(-ageHours / 4.0);

      // Credibilidade da fonte
      const isOfficial = item.source.includes('Oficial') || item.source.includes('Banco Central') || item.source.includes('IBGE') || item.source.includes('Tesouro');
      const credibilityWeight = isOfficial ? 1.0 : 0.75;
      const effectiveWeight = temporalWeight * credibilityWeight * 20;

      const fullText = `${item.headline} ${item.summary || ''}`.toLowerCase();
      let scoredThisArticle = false;

      // WIN
      if (item.targetAsset === 'WIN' || item.targetAsset === 'BOTH') {
        const matchesBull = winKeywordsBullish.some(kw => fullText.includes(kw));
        const matchesBear = winKeywordsBearish.some(kw => fullText.includes(kw));
        if (matchesBull && !matchesBear) {
          winPositive += effectiveWeight;
          scoredThisArticle = true;
        } else if (matchesBear && !matchesBull) {
          winNegative += effectiveWeight;
          scoredThisArticle = true;
        }
      }

      // WDO
      if (item.targetAsset === 'WDO' || item.targetAsset === 'BOTH') {
        const matchesBull = wdoKeywordsBullish.some(kw => fullText.includes(kw));
        const matchesBear = wdoKeywordsBearish.some(kw => fullText.includes(kw));
        if (matchesBull && !matchesBear) {
          wdoPositive += effectiveWeight;
          scoredThisArticle = true;
        } else if (matchesBear && !matchesBull) {
          wdoNegative += effectiveWeight;
          scoredThisArticle = true;
        }
      }

      if (scoredThisArticle) validArticlesCount++;
    }

    if (validArticlesCount === 0) {
      this.winBias = 0;
      this.wdoBias = 0;
      this.confidenceScore = 0;
      this.dataSufficiency = 'DADOS_INSUFICIENTES';
      return;
    }

    // Detecção de Divergência Interna e Ajuste de Confiança
    const winConflict = (winPositive > 0 && winNegative > 0) ? Math.min(winPositive, winNegative) / Math.max(winPositive, winNegative) : 0;
    const wdoConflict = (wdoPositive > 0 && wdoNegative > 0) ? Math.min(wdoPositive, wdoNegative) / Math.max(wdoPositive, wdoNegative) : 0;
    const maxConflict = Math.max(winConflict, wdoConflict);

    const baseConfidence = Math.min(1.0, validArticlesCount / 5);
    this.confidenceScore = Math.max(0.1, Math.round(baseConfidence * (1 - (maxConflict * 0.7)) * 100) / 100);

    const netWin = (winPositive - winNegative) * this.confidenceScore;
    const netWdo = (wdoPositive - wdoNegative) * this.confidenceScore;

    this.winBias = Math.max(-100, Math.min(100, Math.round(netWin)));
    this.wdoBias = Math.max(-100, Math.min(100, Math.round(netWdo)));
    this.dataSufficiency = validArticlesCount >= 2 ? 'OK' : 'DADOS_INSUFICIENTES';
  }

  /**
   * TRAVA DE EVENTOS ECONÔMICOS REAIS CONFIRMADOS
   * Avalia bloqueio estritamente com base em horários reais em Brasília (sem dados fictícios)
   */
  checkEventLockout() {
    const now = Date.now();
    this.isEventLockout = false;
    this.lockoutEvent = null;

    if (!this.events || this.events.length === 0) {
      return {
        isLocked: false,
        imminentEvent: null,
        coverageStatus: 'NAO_CONFIRMADA',
        reason: 'Cobertura de eventos de calendário em tempo real não confirmada. Sem bloqueio automático.'
      };
    }

    for (const ev of this.events) {
      if (ev.impact === 'HIGH') {
        if (!ev.scheduledTime || isNaN(new Date(ev.scheduledTime).getTime())) {
          ev.status = 'HORARIO_DESCONHECIDO';
          continue;
        }

        const evTime = new Date(ev.scheduledTime).getTime();
        const diffMinutes = (evTime - now) / 60000;

        // Evento Vencido: mais de 5 minutos após a divulgação
        if (diffMinutes < -this.lockoutPostMinutes) {
          ev.status = 'VENCIDO';
          continue;
        }

        // Janela de Bloqueio: entre 7 minutos antes até 5 minutos após o horário exato
        if (diffMinutes >= -this.lockoutPostMinutes && diffMinutes <= this.lockoutPreMinutes) {
          this.isEventLockout = true;
          this.lockoutEvent = {
            ...ev,
            remainingMinutes: Math.round(diffMinutes * 10) / 10,
            scheduledTimeBrasilia: new Date(ev.scheduledTime).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }),
            lockoutWindow: `${this.lockoutPreMinutes} min antes / ${this.lockoutPostMinutes} min pós`,
            lockoutReason: `VOLATILIDADE EXTREMA IMINENTE: ${ev.title} (${ev.country}) às ${new Date(ev.scheduledTime).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })}`
          };
          ev.status = 'BLOQUEIO_ATIVO';
          break;
        } else {
          ev.status = 'FUTURO';
        }
      }
    }

    return {
      isLocked: this.isEventLockout,
      imminentEvent: this.lockoutEvent,
      coverageStatus: 'CONFIRMADA',
      reason: this.isEventLockout ? this.lockoutEvent.lockoutReason : 'Nenhum evento de alto impacto na janela de bloqueio.'
    };
  }

  /**
   * Coleta cotações globais ao vivo da internet (DXY, US10Y, S&P500, Nasdaq, Brent, USD/BRL, IBOV)
   */
  async fetchGlobalQuotes() {
    const symbols = [
      { key: 'dxy', ticker: 'DX-Y.NYB', label: 'DXY (Índice Dólar Global)' },
      { key: 'us10y', ticker: '^TNX', label: 'US 10Y Treasury Yield' },
      { key: 'sp500', ticker: 'ES=F', label: 'S&P 500 Futuro' },
      { key: 'nasdaq', ticker: 'NQ=F', label: 'Nasdaq 100 Futuro' },
      { key: 'brent', ticker: 'BZ=F', label: 'Petróleo Brent' },
      { key: 'usdBrl', ticker: 'BRL=X', label: 'Dólar Spot USD/BRL' },
      { key: 'ibov', ticker: '^BVSP', label: 'Ibovespa' }
    ];

    await Promise.allSettled(symbols.map(async s => {
      try {
        const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s.ticker)}?interval=1d&range=2d`;
        const res = await this.httpGet(url, 4500);
        if (res.statusCode === 200) {
          const parsed = JSON.parse(res.body);
          const meta = parsed?.chart?.result?.[0]?.meta;
          if (meta && Number.isFinite(Number(meta.regularMarketPrice))) {
            const price = Number(meta.regularMarketPrice);
            const prev = Number(meta.chartPreviousClose || meta.previousClose || price);
            const changePct = prev > 0 ? Number((((price - prev) / prev) * 100).toFixed(2)) : 0;
            this.globalQuotes[s.key] = {
              label: s.label,
              ticker: s.ticker,
              price: Number(price.toFixed(4)),
              changePct
            };
          }
        }
      } catch (_) {}
    }));
    this.globalQuotes.lastUpdated = new Date().toISOString();
    if (this.globalQuotes.dxy) {
      this.officialData.dxyIndex = `${this.globalQuotes.dxy.price.toFixed(2)} (${this.globalQuotes.dxy.changePct >= 0 ? '+' : ''}${this.globalQuotes.dxy.changePct}%)`;
    }
    if (this.globalQuotes.us10y) {
      this.officialData.us10yYield = `${this.globalQuotes.us10y.price.toFixed(2)}%`;
    }
  }

  /**
   * Coleta manchetes em tempo real do Google News Brasil (Dólar, Ibovespa, Copom, Fed, Macro)
   */
  async fetchGoogleNewsRss() {
    const url = 'https://news.google.com/rss/search?q=dolar+OR+ibovespa+OR+copom+OR+fed+OR+selic+mercado+financeiro&hl=pt-BR&gl=BR&ceid=BR:pt-419';
    try {
      const res = await this.httpGet(url, 4500);
      if (res.statusCode === 200 && res.body) {
        const parsed = this.parseRss(res.body, 'Google News Economia', 'BOTH').slice(0, 15);
        if (parsed.length > 0) this.mergeNews(parsed);
      }
    } catch (_) {}
  }

  /**
   * Coleta integral de todas as fontes externas autorizadas
   */
  async fetchLiveExternalFeeds() {
    await Promise.allSettled([
      this.fetchBcbData(),
      this.fetchIbgeData(),
      this.fetchTesouroData(),
      this.fetchFedData(),
      this.fetchInfoMoneyRss(),
      this.fetchMoneyTimesRss(),
      this.fetchValorRss(),
      this.fetchInvestingRss(),
      this.fetchGoogleNewsRss(),
      this.fetchGlobalQuotes()
    ]);

    this.officialData.lastUpdated = new Date().toISOString();
    this.recalculateBiases();
    this.checkEventLockout();

    return this.getReport();
  }

  async fetchLiveRadar() {
    return this.fetchLiveExternalFeeds();
  }

  /**
   * APRENDIZADO PÓS-EVENTO: REGISTRO DA REAÇÃO DO MERCADO SEM VAZAMENTO FUTURO
   */
  recordMarketReaction(reactionData) {
    const {
      eventId = 'EV_DESCONHECIDO',
      category = 'GERAL',
      predictedBias = 0,
      asset = 'WIN',
      prePrice = 0,
      postPrice5m = 0,
      postPrice15m = 0,
      volatilityAtr = 0,
      mtfContext = {}
    } = reactionData;

    const deltaPrice5m = postPrice5m - prePrice;
    const deltaPrice15m = postPrice15m - prePrice;
    const isWin = asset === 'WIN';

    // Verificação de alinhamento direcional entre o viés e o movimento real do mercado
    let alignment5m = 'NEUTRO';
    if (Math.abs(deltaPrice5m) >= (isWin ? 50 : 2.5)) {
      if ((predictedBias > 0 && deltaPrice5m > 0) || (predictedBias < 0 && deltaPrice5m < 0)) {
        alignment5m = 'ALINHADO';
      } else {
        alignment5m = 'DIVERGENTE';
      }
    }

    const entry = {
      timestamp: new Date().toISOString(),
      eventId,
      category,
      asset,
      predictedBias,
      prePrice,
      postPrice5m,
      postPrice15m,
      deltaPrice5m,
      deltaPrice15m,
      volatilityAtr,
      alignment5m,
      mtfContext
    };

    try {
      let log = [];
      if (fs.existsSync(this.learningLogPath)) {
        const raw = fs.readFileSync(this.learningLogPath, 'utf8');
        log = JSON.parse(raw);
      }
      log.push(entry);
      if (log.length > 500) log = log.slice(-500);
      fs.writeFileSync(this.learningLogPath, JSON.stringify(log, null, 2), 'utf8');
    } catch {
      // Gravação defensiva
    }

    return entry;
  }

  /**
   * Fornece resumo estruturado para integração com a Matriz Técnica (technical-matrix.js)
   */
  getSummaryForTechnicalMatrix(ativo = 'WIN') {
    const lockout = this.checkEventLockout();
    const isWin = ativo === 'WIN';
    const bias = isWin ? this.winBias : this.wdoBias;

    const onlineSources = Object.values(this.sourcesHealth).filter(s => s.status === 'ONLINE').map(s => s.name);

    return {
      ativo,
      macroBias: this.dataSufficiency === 'OK' ? bias : 0,
      confidenceScore: this.confidenceScore,
      dataSufficiency: this.dataSufficiency,
      sourcesSupporting: onlineSources,
      isEventLockout: lockout.isLocked,
      lockoutReason: lockout.imminentEvent?.lockoutReason || null,
      coverageStatus: lockout.coverageStatus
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
    const isWin = ativo === 'WIN';
    const bias = isWin ? this.winBias : this.wdoBias;
    const label = bias > 15 ? 'ALTISTA' : (bias < -15 ? 'BAIXISTA' : 'NEUTRO');

    return {
      ativo: isWin ? 'WIN (Mini-Índice)' : 'WDO (Mini-Dólar)',
      macroBias: bias,
      biasLabel: `${label} (Confiança: ${(this.confidenceScore * 100).toFixed(0)}%)`,
      dataSufficiency: this.dataSufficiency,
      officialData: this.officialData,
      keyFactors: isWin ? [
        { name: 'Taxa Selic (Banco Central)', value: this.officialData.bcbSelic || 'Pendente', status: 'NEUTRAL' },
        { name: 'Câmbio PTAX (Banco Central)', value: this.officialData.bcbPtax || 'Pendente', status: 'NEUTRAL' },
        { name: 'IPCA Acumulado (IBGE)', value: this.officialData.ibgeIpcaRecente || 'Pendente', status: 'NEUTRAL' },
        { name: 'Tesouro Nacional CKAN', value: this.officialData.tesouroStatus || 'Consultando', status: 'NEUTRAL' }
      ] : [
        { name: 'Câmbio PTAX (Banco Central)', value: this.officialData.bcbPtax || 'Pendente', status: 'NEUTRAL' },
        { name: 'Comunicado Fed', value: this.officialData.fedComunicadoRecente || 'Pendente', status: 'NEUTRAL' },
        { name: 'Taxa Selic (Banco Central)', value: this.officialData.bcbSelic || 'Pendente', status: 'NEUTRAL' }
      ]
    };
  }

  getReport() {
    const lockout = this.checkEventLockout();

    // Compatibilidade de propriedades para app.js e server.js
    const formattedNews = this.news.map(n => ({
      ...n,
      time: n.pubDate // compatibilidade com front-end
    }));

    return {
      status: 'ACTIVE',
      lastUpdate: this.officialData.lastUpdated || new Date().toISOString(),
      officialData: this.officialData,
      globalQuotes: this.globalQuotes,
      winBias: this.winBias,
      wdoBias: this.wdoBias,
      confidenceScore: this.confidenceScore,
      dataSufficiency: this.dataSufficiency,
      isEventLockout: lockout.isLocked,
      lockoutReason: lockout.isLocked ? lockout.imminentEvent?.lockoutReason : null,
      upcomingEvents: this.events,
      latestNews: formattedNews,
      preMarketChecklist: this.preMarketChecklist,
      sourcesHealth: this.sourcesHealth,
      winSummary: this.getAssetSummary('WIN'),
      wdoSummary: this.getAssetSummary('WDO')
    };
  }
}

module.exports = new MacroRadar();
