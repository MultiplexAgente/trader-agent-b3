/**
 * connect-chat-watcher.js
 * Monitora o chat do Connect (Toro Trader) no ProfitPro via OCR
 * e extrai sinais de WIN enviados pelos analistas (sem análises próprias).
 */

class ConnectChatWatcher {
  constructor() {
    this.executedKeys = new Set();
  }

  parsePrice(raw) {
    if (!raw) return null;
    const cleaned = String(raw).replace(/[^\d.,]/g, '').replace(/\./g, '').replace(',', '.');
    const num = parseFloat(cleaned);
    if (!Number.isFinite(num) || num < 50000 || num > 300000) return null;
    return Math.round(num);
  }

  parseSignal(ocrText) {
    if (!ocrText || typeof ocrText !== 'string') return null;

    // Ignorar se o card visível estiver marcado como Expirado
    const hasWinCard = /WIN[A-Z]\d{2}/i.test(ocrText);
    if (!hasWinCard) return null;

    // Detectar encerramento
    if (/Encerramento\s+WIN[A-Z]\d{2}/i.test(ocrText)) {
      const closeKey = `CLOSE_${ocrText.match(/(\d{2}:\d{2})/)?.[1] || 'NOW'}`;
      if (!this.executedKeys.has(closeKey)) {
        this.executedKeys.add(closeKey);
        return { action: 'CLOSE', ativo: 'WIN', reason: 'Encerramento WIN detectado no chat Connect' };
      }
    }

    // Detectar card de entrada (C STOP, V STOP, C LIMITE, V LIMITE, C MERCADO, V MERCADO)
    const sideMatch = ocrText.match(/\b([CV])\s*(STOP|LIMITE|MERCADO)\b/i);
    if (!sideMatch) return null;
    if (/Expirado/i.test(ocrText)) return null;

    const side = sideMatch[1].toUpperCase() === 'C' ? 'BUY' : 'SELL';
    const orderType = sideMatch[2].toUpperCase();

    const priceMatch = ocrText.match(/Pre[çc]o[\s\S]{0,80}?R?\$?\s*(1\d{2}\.\d{3})/i)
      || ocrText.match(/R\$\s*(1\d{2}\.\d{3})/i);
    const price = priceMatch ? this.parsePrice(priceMatch[1]) : null;
    if (!price) return null;

    const key = `${side}_${orderType}_${price}`;
    if (this.executedKeys.has(key)) return null;
    this.executedKeys.add(key);

    return {
      action: side,
      ativo: 'WIN',
      orderType,
      price,
      reason: `Sinal Connect (${side} ${orderType} WIN @ ${price})`
    };
  }
}

module.exports = new ConnectChatWatcher();
module.exports.ConnectChatWatcher = ConnectChatWatcher;
