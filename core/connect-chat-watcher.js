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

    const winMatch = ocrText.match(/WIN[A-Z]\d{2}/i);
    const wdoMatch = ocrText.match(/WDO[A-Z]\d{2}/i);
    if (!winMatch && !wdoMatch) return null;
    const ativo = wdoMatch && !winMatch ? 'WDO' : (winMatch ? 'WIN' : 'WDO');

    // Detectar encerramento
    if (new RegExp(`Encerramento\\s+${ativo}[A-Z]\\d{2}`, 'i').test(ocrText)) {
      const closeKey = `CLOSE_${ativo}_${ocrText.match(/(\d{2}:\d{2})/)?.[1] || 'NOW'}`;
      if (!this.executedKeys.has(closeKey)) {
        this.executedKeys.add(closeKey);
        return { action: 'CLOSE', ativo, reason: `Encerramento ${ativo} detectado no chat Connect` };
      }
    }

    // Detectar card de entrada (C STOP, V STOP, C LIMITE, V LIMITE, C MERCADO, V MERCADO)
    const sideMatch = ocrText.match(/\b([CV])\s*(STOP|LIMITE|MERCADO)\b/i);
    if (!sideMatch) return null;
    if (/Expirado/i.test(ocrText)) return null;

    const side = sideMatch[1].toUpperCase() === 'C' ? 'BUY' : 'SELL';
    const orderType = sideMatch[2].toUpperCase();

    const priceRegex = ativo === 'WDO'
      ? /Pre[çc]o[\s\S]{0,80}?R?\$?\s*(\d\.\d{3}(?:,\d+)?)/i
      : /Pre[çc]o[\s\S]{0,80}?R?\$?\s*(1\d{2}\.\d{3})/i;
    const fallbackRegex = ativo === 'WDO'
      ? /R\$\s*(\d\.\d{3}(?:,\d+)?)/i
      : /R\$\s*(1\d{2}\.\d{3})/i;

    const priceMatch = ocrText.match(priceRegex) || ocrText.match(fallbackRegex);
    const price = priceMatch ? this.parsePrice(priceMatch[1], ativo) : null;
    if (!price) return null;

    const key = `${ativo}_${side}_${orderType}_${price}`;
    if (this.executedKeys.has(key)) return null;
    this.executedKeys.add(key);

    return {
      action: side,
      ativo,
      orderType,
      price,
      reason: `Sinal Connect (${side} ${orderType} ${ativo} @ ${price})`
    };
  }
}

module.exports = new ConnectChatWatcher();
module.exports.ConnectChatWatcher = ConnectChatWatcher;
