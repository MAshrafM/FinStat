// backend/utils/smsParser.js
const { toPiastres } = require('./currencyUtils');

const ARABIC_INDIC_MAP = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '٫': '.',
  '٬': ',',
};

const normalizeDigits = (text = '') =>
  String(text).replace(/[٠-٩٫٬]/g, (ch) => ARABIC_INDIC_MAP[ch] || ch);

const normalizeCurrency = (raw = '') => {
  const token = String(raw || '').trim().toUpperCase();
  if (!token || /^(EGP|LE|L\.E\.?|جم|ج\.م\.?|جنيه|ج)$/i.test(token)) return 'EGP';
  if (token === '$' || token === 'USD') return 'USD';
  if (token === '€' || token === 'EUR') return 'EUR';
  if (token === '£' || token === 'GBP') return 'GBP';
  if (/^[A-Z]{3}$/.test(token)) return token;
  return 'EGP';
};

const parseAmount = (raw) => {
  if (raw === undefined || raw === null) return null;
  const cleaned = String(raw).replace(/,/g, '').trim();
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
};

const cleanMerchant = (raw = '') =>
  String(raw || '')
    .replace(/\s+/g, ' ')
    .replace(/^[-–—:؛;,\s]+|[-–—:؛;,\s]+$/g, '')
    .trim()
    .slice(0, 140);

const parseFlexibleDate = (datePart, timePart, fallbackDate) => {
  const ref = fallbackDate ? new Date(fallbackDate) : new Date();
  const safeRef = Number.isNaN(ref.getTime()) ? new Date() : ref;

  if (!datePart) return safeRef;
  const trimmed = String(datePart).trim();
  let hours = 12;
  let minutes = 0;

  if (timePart) {
    const tm = String(timePart).match(/(\d{1,2}):(\d{2})/);
    if (tm) {
      hours = Math.min(23, Math.max(0, parseInt(tm[1], 10)));
      minutes = Math.min(59, Math.max(0, parseInt(tm[2], 10)));
    }
  }

  // DD/MM/YY or DD/MM/YYYY
  let m = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    const day = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    const yr = m[3].length === 2 ? 2000 + parseInt(m[3], 10) : parseInt(m[3], 10);
    const d = new Date(Date.UTC(yr, month - 1, day, hours, minutes, 0));
    if (!Number.isNaN(d.getTime())) return d;
  }

  // DD-MM-YY or YY-MM-DD
  m = trimmed.match(/^(\d{2})-(\d{2})-(\d{2})$/);
  if (m) {
    const a = parseInt(m[1], 10);
    const b = parseInt(m[2], 10);
    const c = parseInt(m[3], 10);
    let yr;
    let month;
    let day;
    // Heuristic: if first part > 12 and third part <= 31, treat as YY-MM-DD (e.g. 26-10-28)
    if (a > 12 && b >= 1 && b <= 12) {
      yr = 2000 + a;
      month = b;
      day = c;
    } else {
      // DD-MM-YY (e.g. 01-12-26)
      day = a;
      month = b;
      yr = 2000 + c;
    }
    const d = new Date(Date.UTC(yr, month - 1, day, hours, minutes, 0));
    if (!Number.isNaN(d.getTime())) return d;
  }

  // YYYY-MM-DD
  m = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) {
    const d = new Date(Date.UTC(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10), hours, minutes, 0));
    if (!Number.isNaN(d.getTime())) return d;
  }

  // MM-DD without year (e.g. NBE credit card "12-25")
  m = trimmed.match(/^(\d{1,2})-(\d{1,2})$/);
  if (m) {
    const month = parseInt(m[1], 10);
    const day = parseInt(m[2], 10);
    let yr = safeRef.getUTCFullYear();
    if (month > safeRef.getUTCMonth() + 2) {
      yr -= 1;
    }
    const d = new Date(Date.UTC(yr, month - 1, day, hours, minutes, 0));
    if (!Number.isNaN(d.getTime())) return d;
  }

  return safeRef;
};

const OTP_PATTERN =
  /(?:\botp\b|one[- ]?time\s+pass(?:word|code)|verification\s+code|security\s+code|passcode|كود\s*(?:التأكيد|التفعيل|التحقق|الأمان)|رمز\s*(?:التحقق|التأكيد|الأمان)|الرقم\s*السري\s*المتغير)/i;

const buildParsedResult = ({
  provider,
  template,
  direction,
  amount,
  currency = 'EGP',
  serviceFee = 0,
  last4 = '',
  merchant = '',
  transactionDate,
  externalTxId = '',
  availableBalance = null,
  accountTypeHint = null,
  confidence = 'high',
}) => ({
  status: 'parsed',
  ignoreReason: null,
  parsed: {
    provider,
    template,
    direction,
    amount,
    amountInPiastres: toPiastres(amount),
    currency: normalizeCurrency(currency),
    serviceFeeInPiastres: serviceFee > 0 ? toPiastres(serviceFee) : 0,
    last4: last4 ? String(last4).trim() : '',
    merchant: cleanMerchant(merchant),
    transactionDate,
    externalTxId: externalTxId ? String(externalTxId).trim() : '',
    availableBalance: Number.isFinite(availableBalance) ? availableBalance : null,
    accountTypeHint,
    confidence,
  },
});

/**
 * Template 1: NBE (National Bank of Egypt) Arabic Credit / Prepaid / Debit SMS
 * Handles optional missing spaces (e.g., رقم0003, عندBDC BACOUS, يوم25/12/26, الساعة11:46, المتاح206401.08EGP).
 */
function parseNbeArabic(text, receivedAt) {
  // 1a. NBE Arabic Credit / Prepaid / Debit card SMS
  const debitMatch = text.match(
    /تم\s*(خصم|سحب|إيداع|ايداع|إضافة|اضافة|استرداد)\s*([\d,]+(?:\.\d+)?)\s*(جم|ج\.?م\.?|جنيه|EGP|USD|EUR|GBP|SAR|AED)\s*(?:من|إلى|الى|على)\s*بطاقة\s*(الائتمان|المدفوعة\s*مقدما|الخصم\s*المباشر)\s*رقم\s*(\d{4})\s*(?:عند|من|لدى)\s*(.+?)\s*يوم\s*([\d/-]+)(?:\s*الساع[ةه]\s*(\d{1,2}:\d{2}))?/i
  );
  if (debitMatch) {
    const verb = debitMatch[1];
    const amount = parseAmount(debitMatch[2]);
    if (amount) {
      const currency = debitMatch[3];
      const cardPhrase = debitMatch[4];
      const last4 = debitMatch[5];
      const merchant = debitMatch[6];
      const dateStr = debitMatch[7];
      const timeStr = debitMatch[8];

      const availMatch = text.match(/المتاح\s*([\d,]+(?:\.\d+)?)/);
      const availableBalance = availMatch ? parseAmount(availMatch[1]) : null;

      let accountTypeHint = 'Bank';
      if (/الائتمان/.test(cardPhrase)) accountTypeHint = 'CreditCard';
      else if (/المدفوعة/.test(cardPhrase)) accountTypeHint = 'Prepaid';

      const isCredit = /(إيداع|ايداع|إضافة|اضافة|استرداد)/.test(verb);

      return buildParsedResult({
        provider: 'nbe',
        template: `nbe_arabic_${accountTypeHint.toLowerCase()}`,
        direction: isCredit ? 'credit' : 'debit',
        amount,
        currency,
        last4,
        merchant,
        transactionDate: parseFlexibleDate(dateStr, timeStr, receivedAt),
        availableBalance,
        accountTypeHint,
        confidence: 'high',
      });
    }
  }

  // 1b. NBE Arabic Instant Transfer (تحويل لحظي / InstaPay) from/to bank account
  // e.g. "تم تنفيذ تحويل لحظي من حسابكم رقم 0180 بمبلغ 150.00 جم إلى احمد ح*** ح**** ا****** رقم مرجعي 299160340004 يوم 12-27 الساعة 14:45 للمزيد اتصل بـ 19623"
  const instantTransferMatch = text.match(
    /تم\s*(تنفيذ|استلام|إضافة|اضافة|إيداع|ايداع)\s*تحويل\s*لحظي\s*(من|إلى|الى|على)\s*حسابكم\s*رقم\s*(\d{4})\s*بمبلغ\s*([\d,]+(?:\.\d+)?)\s*(جم|ج\.?م\.?|جنيه|EGP|USD|EUR|GBP|SAR|AED)(?:\s*(?:إلى|الى|من)\s*(.+?))?(?=\s*(?:رقم\s*مرجعي|يوم|المتاح|للمزيد|$))/i
  );
  if (instantTransferMatch) {
    const verb = instantTransferMatch[1];
    const prep = instantTransferMatch[2];
    const last4 = instantTransferMatch[3];
    const amount = parseAmount(instantTransferMatch[4]);
    if (amount) {
      const currency = instantTransferMatch[5];
      const counterparty = instantTransferMatch[6] || '';
      const refMatch = text.match(/رقم\s*مرجعي\s*:?\s*([A-Za-z0-9]+)/i);
      const dtMatch = text.match(/يوم\s*([\d/-]+)(?:\s*الساع[ةه]\s*(\d{1,2}:\d{2}))?/i);
      const availMatch = text.match(/المتاح\s*([\d,]+(?:\.\d+)?)/);

      const isCredit = /(استلام|إضافة|اضافة|إيداع|ايداع)/.test(verb) || /^(إلى|الى|على)$/.test(prep);
      const cleanCounterparty = cleanMerchant(counterparty);
      const merchant = cleanCounterparty
        ? `Instant Transfer ${isCredit ? 'from' : 'to'} ${cleanCounterparty}`
        : 'Instant Transfer';

      return buildParsedResult({
        provider: 'nbe',
        template: 'nbe_arabic_instant_transfer',
        direction: isCredit ? 'credit' : 'debit',
        amount,
        currency,
        last4,
        merchant,
        transactionDate: parseFlexibleDate(dtMatch?.[1], dtMatch?.[2], receivedAt),
        externalTxId: refMatch?.[1] || '',
        availableBalance: availMatch ? parseAmount(availMatch[1]) : null,
        accountTypeHint: 'Bank',
        confidence: 'high',
      });
    }
  }

  // 1c. NBE Arabic Instant Payment Network (شبكة المدفوعات اللحظية / IPN) card debit/bill payment
  // e.g. "تم خصم مبلغ 278.48 جم لحظيا باستخدام شبكة المدفوعات اللحظية من بطاقتكم (مسبقة الدفع/المرتبات) عند Alexandria Water يوم 12-28 الساعة 23:19 مرجع التاجر 1750794816 للمزيد اتصل بـ 19623."
  const ipnCardMatch = text.match(
    /تم\s*(خصم|سحب|إيداع|ايداع|استرداد)\s*(?:مبلغ\s*)?([\d,]+(?:\.\d+)?)\s*(جم|ج\.?م\.?|جنيه|EGP|USD|EUR|GBP|SAR|AED)\s*(?:لحظيا\s*)?باستخدام\s*شبكة\s*المدفوعات\s*اللحظية\s*(?:من|إلى|الى|على)\s*بطاقتكم\s*(?:\(([^)]+)\)|([^\s]+))?(?:\s*رقم\s*(\d{4}))?\s*(?:عند|من|لدى)\s*(.+?)\s*يوم\s*([\d/-]+)(?:\s*الساع[ةه]\s*(\d{1,2}:\d{2}))?/i
  );
  if (ipnCardMatch) {
    const verb = ipnCardMatch[1];
    const amount = parseAmount(ipnCardMatch[2]);
    if (amount) {
      const currency = ipnCardMatch[3];
      const cardDescriptor = `${ipnCardMatch[4] || ''} ${ipnCardMatch[5] || ''}`;
      const last4 = ipnCardMatch[6] || '';
      const merchant = ipnCardMatch[7];
      const dateStr = ipnCardMatch[8];
      const timeStr = ipnCardMatch[9];

      const refMatch = text.match(/(?:مرجع\s*التاجر|رقم\s*مرجعي)\s*:?\s*([A-Za-z0-9]+)/i);
      const availMatch = text.match(/المتاح\s*([\d,]+(?:\.\d+)?)/);

      let accountTypeHint = 'Bank';
      if (/مسبقة\s*الدفع|مدفوعة\s*مقدما/i.test(cardDescriptor)) {
        accountTypeHint = 'Prepaid';
      } else if (/الائتمان|ائتمان/i.test(cardDescriptor)) {
        accountTypeHint = 'CreditCard';
      }

      const isCredit = /(إيداع|ايداع|استرداد)/.test(verb);

      return buildParsedResult({
        provider: 'nbe',
        template: `nbe_arabic_ipn_${accountTypeHint.toLowerCase()}`,
        direction: isCredit ? 'credit' : 'debit',
        amount,
        currency,
        last4,
        merchant,
        transactionDate: parseFlexibleDate(dateStr, timeStr, receivedAt),
        externalTxId: refMatch?.[1] || '',
        availableBalance: availMatch ? parseAmount(availMatch[1]) : null,
        accountTypeHint,
        confidence: 'high',
      });
    }
  }

  return null;
}

/**
 * Template 2: Vodafone Cash (Arabic recharge, English utility bill, Arabic incoming/outgoing transfer)
 */
function parseVodafoneCash(text, receivedAt) {
  // 2a. Arabic mobile recharge: extract actual wallet deduction ("وخصم 164.29 ج من محفظتك"), NOT face value
  const rechargeMatch = text.match(
    /تم\s*شحن\s*رصيد.*?(?:وخصم|خصم)\s*([\d,]+(?:\.\d+)?)\s*(ج\.?م\.?|جنيه|ج|EGP|LE)\s*من\s*محفظتك/i
  );
  if (rechargeMatch) {
    const amount = parseAmount(rechargeMatch[1]);
    if (amount) {
      const availMatch = text.match(/(?:الحالي|رصيدك\s*الحالي)\s*:?\s*([\d,]+(?:\.\d+)?)/);
      const faceMatch = text.match(/تم\s*شحن\s*رصيد\s*موبايلك\s*ب\s*([\d,]+(?:\.\d+)?)/);
      const merchant = faceMatch
        ? `Vodafone Cash Recharge (${faceMatch[1]} EGP credit)`
        : 'Vodafone Cash Mobile Recharge';
      return buildParsedResult({
        provider: 'vodafone_cash',
        template: 'vodafone_cash_arabic_recharge',
        direction: 'debit',
        amount,
        currency: rechargeMatch[2],
        merchant,
        transactionDate: parseFlexibleDate(null, null, receivedAt),
        availableBalance: availMatch ? parseAmount(availMatch[1]) : null,
        accountTypeHint: 'EWallet',
        confidence: 'high',
      });
    }
  }

  // 2b. English utility/bill payment
  const billMatch = text.match(
    /Your\s+bill\s+for\s+company\s+(.+?)\s+has\s+been\s+paid,\s+and\s+an\s+amount\s+of\s+([\d,]+(?:\.\d+)?)\s*([A-Za-z.]+)\s+has\s+been\s+deducted\s+from\s+your\s+wallet/i
  );
  if (billMatch) {
    const merchant = billMatch[1];
    const amount = parseAmount(billMatch[2]);
    if (amount) {
      const feeMatch = text.match(/service\s+fee.*?is\s+([\d,]+(?:\.\d+)?)/i);
      const dtMatch = text.match(/Transaction\s+date:\s*([\d/-]+)\s+(\d{1,2}:\d{2})/i);
      const txIdMatch = text.match(/Transaction\s+ID:\s*([A-Za-z0-9]+)/i);
      const availMatch = text.match(/current\s+balance\s+is\s+([\d,]+(?:\.\d+)?)/i);

      return buildParsedResult({
        provider: 'vodafone_cash',
        template: 'vodafone_cash_english_bill',
        direction: 'debit',
        amount,
        currency: billMatch[3],
        serviceFee: feeMatch ? parseAmount(feeMatch[1]) || 0 : 0,
        merchant,
        transactionDate: parseFlexibleDate(dtMatch?.[1], dtMatch?.[2], receivedAt),
        externalTxId: txIdMatch?.[1] || '',
        availableBalance: availMatch ? parseAmount(availMatch[1]) : null,
        accountTypeHint: 'EWallet',
        confidence: 'high',
      });
    }
  }

  // 2c. Arabic incoming transfer ("تم استلام مبلغ 1000.00 جنيه من 012... المسجل بإسم ... على رقم محفظتك 010...")
  const receiveMatch = text.match(
    /تم\s*استلام\s*مبلغ\s*([\d,]+(?:\.\d+)?)\s*(ج\.?م\.?|جنيه|ج|EGP|LE)\s*من\s*([^\s؛;]+)/i
  );
  if (receiveMatch) {
    const amount = parseAmount(receiveMatch[1]);
    if (amount) {
      const senderPhone = receiveMatch[3];
      const nameMatch = text.match(/المسجل\s*ب[إا]سم\s+([^\n\r؛;]+?)(?=\s+على\s+رقم|\r|\n|$)/i);
      const walletMatch = text.match(/على\s*رقم\s*محفظتك\s*\d*?(\d{4})\b/);
      const dtMatch = text.match(/بتاريخ\s*(?:(\d{1,2}:\d{2})\s+([\d/-]+)|([\d/-]+)\s+(\d{1,2}:\d{2}))/);
      const txIdMatch = text.match(/رقم\s*العملية\s*:?\s*([A-Za-z0-9]+)/);
      const availMatch = text.match(/رصيدك\s*الحالي\s*:?\s*([\d,]+(?:\.\d+)?)/);

      const datePart = dtMatch ? (dtMatch[2] || dtMatch[3]) : null;
      const timePart = dtMatch ? (dtMatch[1] || dtMatch[4]) : null;
      const senderLabel = nameMatch ? `${cleanMerchant(nameMatch[1])} (${senderPhone})` : senderPhone;

      return buildParsedResult({
        provider: 'vodafone_cash',
        template: 'vodafone_cash_arabic_receive',
        direction: 'credit',
        amount,
        currency: receiveMatch[2],
        last4: walletMatch?.[1] || '',
        merchant: `From ${senderLabel}`,
        transactionDate: parseFlexibleDate(datePart, timePart, receivedAt),
        externalTxId: txIdMatch?.[1] || '',
        availableBalance: availMatch ? parseAmount(availMatch[1]) : null,
        accountTypeHint: 'EWallet',
        confidence: 'high',
      });
    }
  }

  // 2d. Arabic outgoing transfer/payment on Vodafone Cash
  if (/فودافون\s*كاش|vf\.eg|vodafone\s*cash|محفظتك/i.test(text)) {
    const outMatch = text.match(
      /تم\s*(?:تحويل|خصم|دفع)\s*(?:مبلغ)?\s*([\d,]+(?:\.\d+)?)\s*(ج\.?م\.?|جنيه|ج|EGP|LE)/i
    );
    if (outMatch) {
      const amount = parseAmount(outMatch[1]);
      if (amount) {
        const toMatch = text.match(/(?:إلى|الى|لـ|ل)\s*([^\n\r؛;.]+)/);
        const txIdMatch = text.match(/(?:رقم\s*العملية|Transaction\s+ID)\s*:?\s*([A-Za-z0-9]+)/i);
        const availMatch = text.match(/(?:رصيدك\s*الحالي|الحالي)\s*:?\s*([\d,]+(?:\.\d+)?)/);
        return buildParsedResult({
          provider: 'vodafone_cash',
          template: 'vodafone_cash_arabic_debit',
          direction: 'debit',
          amount,
          currency: outMatch[2],
          merchant: toMatch ? toMatch[1] : 'Vodafone Cash Payment',
          transactionDate: parseFlexibleDate(null, null, receivedAt),
          externalTxId: txIdMatch?.[1] || '',
          availableBalance: availMatch ? parseAmount(availMatch[1]) : null,
          accountTypeHint: 'EWallet',
          confidence: 'medium',
        });
      }
    }
  }

  return null;
}

/**
 * Template 3: InstaPay, Telda, and Fawry / myFawry notifications & SMS (English + Arabic)
 */
function parseAppNotificationOrWallet(text, sender, appName, receivedAt) {
  const combinedSource = `${sender || ''} ${appName || ''} ${text}`.toLowerCase();

  let provider = null;
  let accountTypeHint = null;
  if (/instapay|إنستاباي|انستاباي/.test(combinedSource)) {
    provider = 'instapay';
    accountTypeHint = 'Bank';
  } else if (/telda|تيلدا/.test(combinedSource)) {
    provider = 'telda';
    accountTypeHint = 'Prepaid';
  } else if (/fawry|فوري/.test(combinedSource)) {
    provider = 'fawry';
    accountTypeHint = 'Prepaid';
  }

  if (!provider) return null;

  // Guard against pure OTPs from these apps
  if (OTP_PATTERN.test(text) && !/(deducted|paid|sent|received|credited|debited|transferred|spent|خصم|دفع|تحويل|استلام|إيداع|ايداع)/i.test(text)) {
    return null;
  }

  const amtMatch =
    text.match(/(?:EGP|LE|USD|EUR|GBP|SAR|AED)\s*([\d,]+(?:\.\d+)?)/i) ||
    text.match(/([\d,]+(?:\.\d+)?)\s*(EGP|LE|USD|EUR|GBP|SAR|AED|جم|ج\.?م\.?|جنيه)/i);
  if (!amtMatch) return null;

  const isPrefixCurrency = /^(?:EGP|LE|USD|EUR|GBP|SAR|AED)/i.test(amtMatch[0]);
  const amount = parseAmount(isPrefixCurrency ? amtMatch[1] : amtMatch[1]);
  const currency = isPrefixCurrency ? amtMatch[0].match(/^[A-Za-z]+/)[0] : amtMatch[2];
  if (!amount) return null;

  const isCredit = /(received|credited|deposited|top[\s-]?up|added|refund|استلام|إيداع|ايداع|شحن|استرداد)/i.test(text) &&
    !/(sent|paid|deducted|debited|spent|withdrawn|خصم|دفع|سحب)/i.test(text);

  const last4Match = text.match(/(?:card|account|ending|رقم|بطاقة)\s*(?:in|no\.?|#|x+|\*+)?\s*(\d{4})\b/i);
  const merchantMatch =
    text.match(/(?:at|to|from|عند|إلى|الى|من)\s+([A-Za-z0-9\u0600-\u06FF &._-]{2,60})/i);

  return buildParsedResult({
    provider,
    template: `${provider}_notification`,
    direction: isCredit ? 'credit' : 'debit',
    amount,
    currency,
    last4: last4Match?.[1] || '',
    merchant: merchantMatch ? merchantMatch[1] : `${provider.toUpperCase()} Transaction`,
    transactionDate: parseFlexibleDate(null, null, receivedAt),
    accountTypeHint,
    confidence: 'medium',
  });
}

/**
 * Template 3b: Ride-Hailing Trip Fare Notifications (Careem, Uber, inDrive — English + Arabic)
 * Filters out promos, discounts, and arrival-only alerts without a completed trip fare.
 */
function parseRideHailingNotification(text, sender, appName, receivedAt) {
  const combinedSource = `${sender || ''} ${appName || ''} ${text}`.toLowerCase();

  let provider = null;
  let displayName = null;
  if (/careem|كريم/.test(combinedSource)) {
    provider = 'careem';
    displayName = 'Careem';
  } else if (/\buber\b|أوبر|اوبر/.test(combinedSource)) {
    provider = 'uber';
    displayName = 'Uber';
  } else if (/indrive|indriver|إن\s*درايف|ان\s*درايف|اندرايف/.test(combinedSource)) {
    provider = 'indrive';
    displayName = 'inDrive';
  }

  if (!provider) return null;

  // Guard against OTPs and promotional/discount notifications
  if (OTP_PATTERN.test(text)) return null;

  const hasTripFareSignal =
    /(fare|trip|ride|receipt|total|charged|paid|completed|ended|thanks?\s+(?:for\s+)?riding|your\s+bill|amount\s+due|رحلتك|الرحلة|تكلفة|أجرة|اجرة|الإجمالي|الاجمالي|فاتورة|المبلغ|تم\s*خصم|تم\s*دفع|انتهت)/i.test(
      text
    );
  const hasPromoSignal =
    /(promo|voucher|coupon|cashback|\b\d+%\s*off\b|discount\s+up\s+to|save\s+up\s+to|get\s+\d+%|خصم\s*\d+%|كود\s*خصم|برومو|كوبون|عرض\s*خاص)/i.test(
      text
    );

  if (hasPromoSignal && !/(receipt|charged|paid|completed|ended|فاتورة|تم\s*خصم|تم\s*دفع|انتهت)/i.test(text)) {
    return null;
  }
  if (!hasTripFareSignal) {
    return null;
  }

  const amtMatch =
    text.match(/(?:EGP|LE|L\.E\.?|USD|EUR|GBP|SAR|AED|ج\.?م\.?|جنيه|جم)\s*([\d,]+(?:\.\d+)?)/i) ||
    text.match(/([\d,]+(?:\.\d+)?)\s*(EGP|LE|L\.E\.?|USD|EUR|GBP|SAR|AED|جم|ج\.?م\.?|جنيه|ج\b)/i);
  if (!amtMatch) return null;

  const isPrefixCurrency = /^(?:EGP|LE|L\.E\.?|USD|EUR|GBP|SAR|AED|ج\.?م\.?|جنيه|جم)/i.test(amtMatch[0]);
  const amount = parseAmount(amtMatch[1]);
  const currency = isPrefixCurrency
    ? amtMatch[0].replace(/[\d,.\s]+$/g, '').trim()
    : amtMatch[2];
  if (!amount) return null;

  let accountTypeHint = null;
  if (/\bcash\b|كاش|نقد(?:اً|ا|يا|ي)?/i.test(text)) {
    accountTypeHint = 'Cash';
  } else if (/(card|visa|mastercard|credit|بطاقة|ائتمان)/i.test(text)) {
    accountTypeHint = 'CreditCard';
  }

  const last4Match = text.match(/(?:card|ending|••••|\*{2,4}|رقم)\s*(\d{4})\b/i);

  return buildParsedResult({
    provider,
    template: `${provider}_trip_fare`,
    direction: 'debit',
    amount,
    currency,
    last4: last4Match?.[1] || '',
    merchant: `${displayName} Trip`,
    transactionDate: parseFlexibleDate(null, null, receivedAt),
    accountTypeHint,
    confidence: 'high',
  });
}

/**
 * Template 4: Generic English / Arabic transaction fallback
 */
function parseGenericTransaction(text, receivedAt) {
  const hasDebitVerb = /(debited|deducted|charged|spent|paid|purchase|withdrawn|تم\s*خصم|تم\s*سحب|تم\s*دفع|تم\s*تحويل)/i.test(text);
  const hasCreditVerb = /(credited|received|deposited|refund|تم\s*استلام|تم\s*إيداع|تم\s*ايداع|تم\s*إضافة)/i.test(text);
  if (!hasDebitVerb && !hasCreditVerb) return null;

  const amtMatch =
    text.match(/(?:EGP|LE|USD|EUR|GBP|SAR|AED)\s*([\d,]+(?:\.\d+)?)/i) ||
    text.match(/([\d,]+(?:\.\d+)?)\s*(EGP|LE|USD|EUR|GBP|SAR|AED|جم|ج\.?م\.?|جنيه)/i);
  if (!amtMatch) return null;

  const isPrefixCurrency = /^(?:EGP|LE|USD|EUR|GBP|SAR|AED)/i.test(amtMatch[0]);
  const amount = parseAmount(amtMatch[1]);
  const currency = isPrefixCurrency ? amtMatch[0].match(/^[A-Za-z]+/)[0] : amtMatch[2];
  if (!amount) return null;

  const last4Match = text.match(/(?:card|account|ending|رقم|بطاقة)\s*(?:in|no\.?|#|x+|\*+)?\s*(\d{4})\b/i);
  const merchantMatch = text.match(/(?:at|to|from|عند|لدى)\s+([A-Za-z0-9\u0600-\u06FF &._-]{2,60})/i);

  return buildParsedResult({
    provider: 'generic',
    template: 'generic_transaction',
    direction: hasCreditVerb && !hasDebitVerb ? 'credit' : 'debit',
    amount,
    currency,
    last4: last4Match?.[1] || '',
    merchant: merchantMatch ? merchantMatch[1] : 'Bank Transaction',
    transactionDate: parseFlexibleDate(null, null, receivedAt),
    accountTypeHint: /credit|ائتمان/i.test(text) ? 'CreditCard' : null,
    confidence: 'low',
  });
}

/**
 * Pure deterministic parser for Egyptian bank SMS & mobile app notifications.
 * Transaction-first ordering ensures valid receipts with promotional footers are never dropped.
 *
 * @param {object} input
 * @param {string} input.body
 * @param {string} [input.sender]
 * @param {string} [input.appName]
 * @param {string|Date} [input.receivedAt]
 * @returns {{ status: 'parsed'|'ignored', ignoreReason: string|null, parsed: object|null }}
 */
function parseSmsMessage({ body = '', sender = '', appName = '', receivedAt = null } = {}) {
  const normalized = normalizeDigits(body).trim();
  if (!normalized) {
    return { status: 'ignored', ignoreReason: 'empty_body', parsed: null };
  }

  // 1. Transaction-first provider templates
  const nbeResult = parseNbeArabic(normalized, receivedAt);
  if (nbeResult) return nbeResult;

  const vfResult = parseVodafoneCash(normalized, receivedAt);
  if (vfResult) return vfResult;

  const appResult = parseAppNotificationOrWallet(normalized, sender, appName, receivedAt);
  if (appResult) return appResult;

  const rideResult = parseRideHailingNotification(normalized, sender, appName, receivedAt);
  if (rideResult) return rideResult;

  // 2. OTP / Verification noise filter (after specific transaction templates)
  if (OTP_PATTERN.test(normalized)) {
    return { status: 'ignored', ignoreReason: 'otp_or_verification', parsed: null };
  }

  // 3. Generic transaction fallback
  const genericResult = parseGenericTransaction(normalized, receivedAt);
  if (genericResult) return genericResult;

  return { status: 'ignored', ignoreReason: 'no_transaction_pattern', parsed: null };
}

module.exports = {
  parseSmsMessage,
  normalizeDigits,
  normalizeCurrency,
  parseFlexibleDate,
};
