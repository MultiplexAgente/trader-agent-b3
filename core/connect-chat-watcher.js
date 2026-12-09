/**
 * connect-chat-watcher.js
 * Monitora o chat do Connect (Toro Trader) no ProfitPro via OCR
 * e extrai sinais de WIN enviados pelos analistas (sem análises próprias).
 */

class ConnectChatWatcher {
  constructor() {
    this.executedKeys = new Set();
  }

  parsePrice(raw, ativo = 'WIN') {
    if (!raw) return null;
    const cleaned = String(raw).replace(/[^\d.,]/g, '').replace(/\./g, '').replace(',', '.');
    const num = parseFloat(cleaned);
    if (!Number.isFinite(num)) return null;
    if (ativo === 'WDO') {
      if (num < 1000 || num > 15000) return null;
      return Math.round(num * 10) / 10;
    }
    if (num < 50000 || num > 300000) return null;
    return Math.round(num);
  }

  parseSignal(ocrText) {
    if (!ocrText || typeof ocrText !== 'string') return null;

    const matches = [...ocrText.matchAll(/\b(WIN|WDO)[A-Z]\d{2}\b/gi)];
    if (matches.length === 0) return null;
    const lastMatch = matches[matches.length - 1];
    const lastIdx = lastMatch.index;
    const cardText = ocrText.slice(lastIdx, lastIdx + 500);
    const ativo = lastMatch[1].toUpperCase();

    // Detectar encerramento
    if (new RegExp(`Encerramento\\s+${ativo}[A-Z]\\d{2}`, 'i').test(cardText)) {
      const closeKey = `CLOSE_${ativo}_${cardText.match(/(\d{2}:\d{2})/)?.[1] || 'NOW'}`;
      if (!this.executedKeys.has(closeKey)) {
        this.executedKeys.add(closeKey);
        return { action: 'CLOSE', ativo, reason: `Encerramento ${ativo} detectado no chat Connect` };
      }
    }

    // Detectar card ativo (mesmo se o OCR não ler o badge colorido C STOP / V STOP, basta ter Visualizar ou Valido até hoje + Preço e não estar Expirado)
    if (/Expirado/i.test(cardText)) return null;
    const hasActiveCardMarker = /Visualizar|Valido\s+at[ée]/i.test(cardText);
    const sideMatch = cardText.match(/\b([CV])\s*(STOP|LIMITE|MERCADO)\b/i);
    if (!sideMatch && !hasActiveCardMarker) return null;

    const side = sideMatch ? (sideMatch[1].toUpperCase() === 'C' ? 'BUY' : 'SELL') : 'EXECUTE';
    const orderType = sideMatch ? sideMatch[2].toUpperCase() : 'CARD';

    const priceRegex = ativo === 'WDO'
      ? /Pre[çc]o[\s\S]{0,80}?R?\$?\s*(\d\.\d{3}(?:,\d+)?)/i
      : /Pre[çc]o[\s\S]{0,80}?R?\$?\s*(1\d{2}\.\d{3})/i;
    const fallbackRegex = ativo === 'WDO'
      ? /R\$\s*(\d\.\d{3}(?:,\d+)?)/i
      : /R\$\s*(1\d{2}\.\d{3})/i;

    const priceMatch = cardText.match(priceRegex) || cardText.match(fallbackRegex);
    const price = priceMatch ? this.parsePrice(priceMatch[1], ativo) : null;
    if (!price) return null;

    const key = `${ativo}_${side}_${orderType}_${price}`;
    if (this.executedKeys.has(key)) return null;

    return {
      key,
      action: side,
      ativo,
      orderType,
      price,
      reason: `Sinal Connect (${side} ${orderType} ${ativo} @ ${price})`
    };
  }

  markExecuted(key) {
    if (key) this.executedKeys.add(key);
  }
}

module.exports = new ConnectChatWatcher();
module.exports.ConnectChatWatcher = ConnectChatWatcher;
