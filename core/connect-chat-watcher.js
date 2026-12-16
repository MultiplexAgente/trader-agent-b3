/**
 * connect-chat-watcher.js
 * Monitora o chat do Connect (Toro Trader) no ProfitPro via OCR
 * e extrai sinais de WIN enviados pelos analistas (sem análises próprias).
 */

const fs = require('fs');
const path = require('path');

const EXECUTED_FILE = path.join(__dirname, '..', 'data', 'connect-executed-cards.json');

class ConnectChatWatcher {
  constructor() {
    this.executedKeys = new Set();
    this.loadExecuted();
  }

  loadExecuted() {
    try {
      if (fs.existsSync(EXECUTED_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(EXECUTED_FILE, 'utf8'));
        const today = new Date().toISOString().slice(0, 10);
        if (parsed && parsed.date === today && Array.isArray(parsed.keys)) {
          for (const k of parsed.keys) this.executedKeys.add(k);
        }
      }
    } catch (_) {}
  }

  saveExecuted() {
    try {
      const today = new Date().toISOString().slice(0, 10);
      fs.writeFileSync(EXECUTED_FILE, JSON.stringify({ date: today, keys: [...this.executedKeys] }, null, 2), 'utf8');
    } catch (_) {}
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

    // Aceitar apenas o ÚLTIMO card real (com "- BMF") do chat, ignorando citações ("C Stop - WINZ26 - BMF")
    const allCardHeaders = [...ocrText.matchAll(/\b([A-Z]{3,5}\d{1,2})\s*[-–]\s*BMF\b/gi)]
      .filter(m => {
        const before = ocrText.slice(Math.max(0, m.index - 20), m.index);
        return !/(Stop|Limite|Mercado)\s*[-–]\s*$/i.test(before);
      });
    if (allCardHeaders.length === 0) return null;
    const lastHeader = allCardHeaders[allCardHeaders.length - 1];
    const lastSymbol = lastHeader[1].toUpperCase();
    if (!/^WIN[A-Z]\d{2}$/.test(lastSymbol)) return null;

    const lastIdx = lastHeader.index;
    const afterCardText = ocrText.slice(lastIdx);
    const cardText = afterCardText.slice(0, 450);
    // Bloqueio extra: se houver menção a BIT ou WDO abaixo do cabeçalho WIN, não clicar
    if (/\b(BIT|WDO)[A-Z]\d{2}\b/i.test(cardText)) return null;
    // Se já existe "Encerramento WIN" ou "Vamos stopar" DEPOIS deste card no chat, a operação já foi encerrada
    if (/Encerramento\s+WIN|Vamos\s+stopar/i.test(afterCardText)) return null;
    const ativo = lastSymbol.slice(0, 3);

    // Detectar card ativo (mesmo se o OCR não ler o badge colorido C STOP / V STOP, basta ter Visualizar ou Valido até hoje + Preço e não estar Expirado)
    if (/Expirado/i.test(cardText)) return null;

    // Validar horário "Valido até hoje, HH:MM" e idade do card contra o relógio local atual
    const now = new Date();
    const nowMins = now.getHours() * 60 + now.getMinutes();
    const validUntilMatch = cardText.match(/Valido\s+at[ée]\s+hoje,?\s*(\d{1,2}):(\d{2})/i);
    if (validUntilMatch) {
      const validMins = parseInt(validUntilMatch[1], 10) * 60 + parseInt(validUntilMatch[2], 10);
      if (nowMins >= validMins) return null;
    }
    const hasActiveCardMarker = /Visualizar|Valido\s+at[ée]/i.test(cardText);
    const sideMatch = cardText.match(/\b([CV])\s*(STOP|LIMITE|MERCADO)\b/i);
    if (!sideMatch && !hasActiveCardMarker) return null;

    const side = sideMatch ? (sideMatch[1].toUpperCase() === 'C' ? 'BUY' : 'SELL') : 'EXECUTE';
    const orderType = sideMatch ? sideMatch[2].toUpperCase() : 'CARD';

    const priceMatch = cardText.match(/Pre[çc]o[\s\S]{0,80}?R?\$?\s*(1\d{2}\.\d{3})/i)
      || cardText.match(/R\$\s*(1\d{2}\.\d{3})/i);
    const rawPrice = priceMatch ? priceMatch[1] : null;
    if (!rawPrice) return null;

    const timeMatches = [...cardText.matchAll(/\b(\d{1,2}:\d{2})\b/g)];
    const cardTime = timeMatches.length > 0 ? timeMatches[timeMatches.length - 1][1] : 'NA';
    // Bloqueia cards com mais de 10 minutos de atraso em relação ao relógio local
    if (cardTime !== 'NA') {
      const [ch, cm] = cardTime.split(':').map(Number);
      const cardMins = ch * 60 + cm;
      const diffMins = nowMins - cardMins;
      if (diffMins > 10 && diffMins < 720) return null;
    }
    const key = `${ativo}_${rawPrice}_${cardTime}`;
    if (this.executedKeys.has(key)) return null;

    return {
      key,
      action: side,
      ativo,
      orderType,
      price: rawPrice,
      reason: `Sinal Connect (${side} ${orderType} ${ativo} @ ${rawPrice})`
    };
  }

  markExecuted(key) {
    if (key) {
      this.executedKeys.add(key);
      this.saveExecuted();
    }
  }
}

module.exports = new ConnectChatWatcher();
module.exports.ConnectChatWatcher = ConnectChatWatcher;
