// backend/tests/unit/smsParser.test.js
const { parseSmsMessage } = require('../../utils/smsParser');

describe('smsParser (Bilingual Egyptian SMS & App Notification Parser)', () => {
  const REF_DATE = '2026-12-26T08:00:00.000Z';

  const FIXTURES = {
    nbeCredit:
      'تم خصم 179.99 جم من بطاقة الائتمان رقم 1111  عند Google One يوم 12-25 الساعة 20:26 المتاح 40682.35 جم والمتبقي من حد الاستخدام الشهري بالعملة الأجنبية بما يعادل 41309.05 جم للمزيد اتصل ب 19623.',
    nbePrepaid:
      'تم خصم 387.6 EGP من بطاقة المدفوعة مقدما رقم 2222 عند WE-FBB-Pre يوم 25/12/26 الساعه 13:04 المتاح 68.92EGP للمزيد إتصل ب ١٩٦٢٣',
    nbeDebitNoSpaces:
      'تم خصم 1000 EGP من بطاقة الخصم المباشر رقم3333 عندBDC BACOUS              A يوم25/12/26 الساعة11:46 المتاح206401.08EGP  للمزيد اتصل ب ١٩٦٢٣',
    nbeInstantTransfer:
      'تم تنفيذ تحويل لحظي من حسابكم رقم 5555 بمبلغ 150.00 جم إلى احمد ح*** ح**** ا****** رقم مرجعي 299160340004 يوم 12-27 الساعة 14:45 للمزيد اتصل بـ 19623',
    nbeIpnPrepaid:
      'تم خصم مبلغ 278.48 جم لحظيا باستخدام شبكة المدفوعات اللحظية من بطاقتكم (مسبقة الدفع/المرتبات) عند Alexandria Water يوم 12-28 الساعة 23:19 مرجع التاجر 1750794816 للمزيد اتصل بـ 19623.',
    vfRechargeWithPromo:
      'تم شحن رصيد موبايلك ب 115 ج بنجاح وخصم 164.29 ج من محفظتك شاملة الضريبة; رصيد حسابك في فودافون كاش الحالي 52.35.فودافون كاش خدمات متعدهاش، اعمل أي معاملة دفع بفودافون كاش وهتكسب موتوسيكل ,جنيه دهب أوهدايا تانية كتير! https://vf.eg/p?id=paymentspromo',
    vfEnglishBill:
      'Your bill for company Petrotrade has been paid, and an amount of 102 EGP has been deducted from your wallet. The service fee for this transaction is 7 EGP. Transaction date: 01-12-26 08:07. Transaction ID: 026368531220. Your current balance is 216.64 LE. You can check your payment receipt for 30 days through the following link https://vf.eg/vfCashUtilitiesReceipt?RRN=026368531220. You can now recharge any electricity card using Vodafone Cash from your location.',
    vfArabicReceive:
      'تم استلام مبلغ 1000.00 جنيه من 01200000001؛\nالمسجل بإسم AHMED TEST USER\nعلى رقم محفظتك 01000004444 بتاريخ 21:59 26-10-28.\nرصيدك الحالي: 1033.27 جنيه\nرقم العملية: 025195818556\n تقدر تتابع كل مصروفاتك من تاريخ المعاملات على أبلكيشن أنا فودافون http://vf.eg/vfcash',
    instapayNotif:
      'InstaPay: You sent 450.00 EGP to Telda Card successfully.',
    teldaNotif:
      'Telda: You spent EGP 125.50 at Carrefour Market.',
    fawryNotif:
      'myFawry: Paid 210 EGP to Electricity Bill successfully.',
  };

  test('1. parses NBE Arabic Credit Card SMS (جم, MM-DD date, last4, merchant, available balance)', () => {
    const res = parseSmsMessage({ body: FIXTURES.nbeCredit, sender: 'NBE', receivedAt: REF_DATE });
    expect(res.status).toBe('parsed');
    expect(res.parsed.provider).toBe('nbe');
    expect(res.parsed.accountTypeHint).toBe('CreditCard');
    expect(res.parsed.direction).toBe('debit');
    expect(res.parsed.amount).toBe(179.99);
    expect(res.parsed.amountInPiastres).toBe(17999);
    expect(res.parsed.currency).toBe('EGP');
    expect(res.parsed.last4).toBe('1111');
    expect(res.parsed.merchant).toBe('Google One');
    expect(res.parsed.availableBalance).toBe(40682.35);
    expect(res.parsed.transactionDate.toISOString().slice(0, 10)).toBe('2026-12-25');
  });

  test('2. parses NBE Arabic Prepaid Card SMS (EGP, الساعه variant, DD/MM/YY)', () => {
    const res = parseSmsMessage({ body: FIXTURES.nbePrepaid, sender: 'NBE', receivedAt: REF_DATE });
    expect(res.status).toBe('parsed');
    expect(res.parsed.accountTypeHint).toBe('Prepaid');
    expect(res.parsed.amountInPiastres).toBe(38760);
    expect(res.parsed.last4).toBe('2222');
    expect(res.parsed.merchant).toBe('WE-FBB-Pre');
    expect(res.parsed.availableBalance).toBe(68.92);
    expect(res.parsed.transactionDate.toISOString().slice(0, 10)).toBe('2026-12-25');
  });

  test('3. parses NBE Arabic Debit Card SMS with missing spaces and normalizes merchant whitespace', () => {
    const res = parseSmsMessage({ body: FIXTURES.nbeDebitNoSpaces, sender: 'NBE', receivedAt: REF_DATE });
    expect(res.status).toBe('parsed');
    expect(res.parsed.accountTypeHint).toBe('Bank');
    expect(res.parsed.amountInPiastres).toBe(100000);
    expect(res.parsed.last4).toBe('3333');
    expect(res.parsed.merchant).toBe('BDC BACOUS A');
    expect(res.parsed.availableBalance).toBe(206401.08);
  });

  test('4. parses Vodafone Cash Arabic recharge extracting actual wallet deduction (164.29) despite promo footer', () => {
    const res = parseSmsMessage({ body: FIXTURES.vfRechargeWithPromo, sender: 'VF-Cash', receivedAt: REF_DATE });
    expect(res.status).toBe('parsed');
    expect(res.parsed.provider).toBe('vodafone_cash');
    expect(res.parsed.accountTypeHint).toBe('EWallet');
    expect(res.parsed.direction).toBe('debit');
    expect(res.parsed.amount).toBe(164.29);
    expect(res.parsed.amountInPiastres).toBe(16429);
    expect(res.parsed.availableBalance).toBe(52.35);
  });

  test('5. parses Vodafone Cash English utility bill with service fee and Transaction ID', () => {
    const res = parseSmsMessage({ body: FIXTURES.vfEnglishBill, sender: 'VF-Cash', receivedAt: REF_DATE });
    expect(res.status).toBe('parsed');
    expect(res.parsed.provider).toBe('vodafone_cash');
    expect(res.parsed.merchant).toBe('Petrotrade');
    expect(res.parsed.amount).toBe(102);
    expect(res.parsed.amountInPiastres).toBe(10200);
    expect(res.parsed.serviceFeeInPiastres).toBe(700);
    expect(res.parsed.externalTxId).toBe('026368531220');
    expect(res.parsed.availableBalance).toBe(216.64);
    expect(res.parsed.transactionDate.toISOString().slice(0, 10)).toBe('2026-12-01');
  });

  test('6. parses Vodafone Cash Arabic incoming transfer with wallet last4 and externalTxId', () => {
    const res = parseSmsMessage({ body: FIXTURES.vfArabicReceive, sender: 'VF-Cash', receivedAt: REF_DATE });
    expect(res.status).toBe('parsed');
    expect(res.parsed.provider).toBe('vodafone_cash');
    expect(res.parsed.direction).toBe('credit');
    expect(res.parsed.amountInPiastres).toBe(100000);
    expect(res.parsed.last4).toBe('4444');
    expect(res.parsed.externalTxId).toBe('025195818556');
    expect(res.parsed.merchant).toContain('AHMED TEST USER');
    expect(res.parsed.transactionDate.toISOString().slice(0, 10)).toBe('2026-10-28');
  });

  test('7. parses InstaPay, Telda, and Fawry Android app notifications', () => {
    const insta = parseSmsMessage({ body: FIXTURES.instapayNotif, appName: 'InstaPay', receivedAt: REF_DATE });
    expect(insta.status).toBe('parsed');
    expect(insta.parsed.provider).toBe('instapay');
    expect(insta.parsed.accountTypeHint).toBe('Bank');
    expect(insta.parsed.amountInPiastres).toBe(45000);

    const telda = parseSmsMessage({ body: FIXTURES.teldaNotif, appName: 'Telda', receivedAt: REF_DATE });
    expect(telda.status).toBe('parsed');
    expect(telda.parsed.provider).toBe('telda');
    expect(telda.parsed.accountTypeHint).toBe('Prepaid');
    expect(telda.parsed.amountInPiastres).toBe(12550);

    const fawry = parseSmsMessage({ body: FIXTURES.fawryNotif, appName: 'myFawry', receivedAt: REF_DATE });
    expect(fawry.status).toBe('parsed');
    expect(fawry.parsed.provider).toBe('fawry');
    expect(fawry.parsed.accountTypeHint).toBe('Prepaid');
    expect(fawry.parsed.amountInPiastres).toBe(21000);
  });

  test('8. ignores pure OTP, verification codes, and standalone promo SMS (R5)', () => {
    expect(
      parseSmsMessage({ body: 'كود التأكيد الخاص بك هو 482910 لا تشاركه مع أحد', sender: 'NBE' }).status
    ).toBe('ignored');
    expect(
      parseSmsMessage({ body: 'Your OTP is 918273 for online purchase. Valid for 5 minutes.', sender: 'NBE' }).status
    ).toBe('ignored');
    expect(
      parseSmsMessage({ body: 'Special 20% cashback offer on all weekend shopping!', sender: 'BankPromo' }).status
    ).toBe('ignored');
  });

  test('9. meets performance NFR R11 (< 10 ms average per SMS over 200 iterations)', () => {
    const samples = Object.values(FIXTURES);
    const iterations = 200;
    const start = process.hrtime.bigint();
    for (let i = 0; i < iterations; i += 1) {
      for (const body of samples) {
        parseSmsMessage({ body, receivedAt: REF_DATE });
      }
    }
    const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
    const avgPerSmsMs = elapsedMs / (iterations * samples.length);
    expect(avgPerSmsMs).toBeLessThan(10);
  });

  test('10. parses NBE Arabic instant transfer (تحويل لحظي) with account last4, recipient, reference number, and date/time', () => {
    const res = parseSmsMessage({ body: FIXTURES.nbeInstantTransfer, sender: 'NBE', receivedAt: '2026-12-28T06:00:00.000Z' });
    expect(res.status).toBe('parsed');
    expect(res.parsed.provider).toBe('nbe');
    expect(res.parsed.template).toBe('nbe_arabic_instant_transfer');
    expect(res.parsed.direction).toBe('debit');
    expect(res.parsed.accountTypeHint).toBe('Bank');
    expect(res.parsed.amount).toBe(150);
    expect(res.parsed.amountInPiastres).toBe(15000);
    expect(res.parsed.currency).toBe('EGP');
    expect(res.parsed.last4).toBe('5555');
    expect(res.parsed.externalTxId).toBe('299160340004');
    expect(res.parsed.merchant).toContain('Instant Transfer to احمد');
    expect(res.parsed.transactionDate.toISOString().slice(0, 10)).toBe('2026-12-27');
  });

  test('11. parses NBE Arabic IPN prepaid card payment (شبكة المدفوعات اللحظية / مسبقة الدفع) with merchant ref and Prepaid hint', () => {
    const res = parseSmsMessage({ body: FIXTURES.nbeIpnPrepaid, sender: 'NBE', receivedAt: '2026-12-28T21:20:00.000Z' });
    expect(res.status).toBe('parsed');
    expect(res.parsed.provider).toBe('nbe');
    expect(res.parsed.template).toBe('nbe_arabic_ipn_prepaid');
    expect(res.parsed.direction).toBe('debit');
    expect(res.parsed.accountTypeHint).toBe('Prepaid');
    expect(res.parsed.amount).toBe(278.48);
    expect(res.parsed.amountInPiastres).toBe(27848);
    expect(res.parsed.currency).toBe('EGP');
    expect(res.parsed.merchant).toBe('Alexandria Water');
    expect(res.parsed.externalTxId).toBe('1750794816');
    expect(res.parsed.transactionDate.toISOString().slice(0, 10)).toBe('2026-12-28');
  });

  test('12. parses Careem, Uber, and inDrive trip fare notifications (English & Arabic) and ignores promos/arrival alerts', () => {
    const careem = parseSmsMessage({
      appName: 'Careem',
      body: 'Thanks for riding with Careem! Your trip total is EGP 145.50 paid by Cash.',
      receivedAt: REF_DATE,
    });
    expect(careem.status).toBe('parsed');
    expect(careem.parsed.provider).toBe('careem');
    expect(careem.parsed.merchant).toBe('Careem Trip');
    expect(careem.parsed.amountInPiastres).toBe(14550);
    expect(careem.parsed.accountTypeHint).toBe('Cash');

    const uber = parseSmsMessage({
      appName: 'Uber',
      body: 'Your Uber trip receipt: Total 92.00 EGP charged to Visa ending 1111.',
      receivedAt: REF_DATE,
    });
    expect(uber.status).toBe('parsed');
    expect(uber.parsed.provider).toBe('uber');
    expect(uber.parsed.merchant).toBe('Uber Trip');
    expect(uber.parsed.amountInPiastres).toBe(9200);
    expect(uber.parsed.accountTypeHint).toBe('CreditCard');
    expect(uber.parsed.last4).toBe('1111');

    const indrive = parseSmsMessage({
      appName: 'inDrive',
      body: 'انتهت رحلتك بنجاح. أجرة الرحلة 75 جنيه كاش.',
      receivedAt: REF_DATE,
    });
    expect(indrive.status).toBe('parsed');
    expect(indrive.parsed.provider).toBe('indrive');
    expect(indrive.parsed.merchant).toBe('inDrive Trip');
    expect(indrive.parsed.amountInPiastres).toBe(7500);
    expect(indrive.parsed.accountTypeHint).toBe('Cash');

    // Promo & driver-arrival alerts should be ignored
    expect(
      parseSmsMessage({
        appName: 'Uber',
        body: 'Get 50% off up to 40 EGP on your next ride with promo code SAVE50!',
        receivedAt: REF_DATE,
      }).status
    ).toBe('ignored');
    expect(
      parseSmsMessage({
        appName: 'Careem',
        body: 'Your captain Ahmed is arriving in 3 minutes.',
        receivedAt: REF_DATE,
      }).status
    ).toBe('ignored');
  });
});
