# Alpaca Setup — إعداد Alpaca

## 1. المفاتيح
1. أنشئ حساباً في https://alpaca.markets (الحساب المجاني يكفي للاختبار).
2. من لوحة التحكم ← API Keys ← أنشئ مفتاحاً (Key ID + Secret).
3. ضعهما في `.env.local` على جهازك، أو في Environment Variables في الاستضافة (Vercel / Render). **لا ترفعهما إلى GitHub أبداً.**

```bash
ALPACA_API_KEY_ID=...
ALPACA_API_SECRET_KEY=...
ALPACA_STOCK_FEED=iex
ALPACA_OPTIONS_FEED=indicative
NEXT_PUBLIC_ALPACA_ENABLED=true
NEXT_PUBLIC_ALPACA_STOCK_FEED=iex
```

## 2. وضع الاختبار (المجاني)
| | المجاني | المدفوع (Algo Trader Plus) |
|---|---|---|
| الأسهم | IEX — بورصة واحدة (Single-Venue) | SIP — كل البورصات |
| الخيارات | Indicative — أسعار مشتقة، صفقات متأخرة 15 دقيقة | OPRA — لحظي |
| الشارة في التطبيق | `TEST · INDICATIVE FEED` + `DELAYED` | `LIVE` |
| التنبيهات | موسومة `[TEST]` | عادية |
| ذاكرة الفرص | منفصلة (`sof.contractMemory.test.v1`) | الذاكرة الحقيقية |
| Data Confidence | ≤ 45 للخيارات · ≤ 85 للأسهم | حسب الجودة الفعلية |

في الوضع المجاني يصلح الاختبار لـ: الاتصال، الواجهة، الفلاتر، منطق التنبيهات، الذاكرة. ولا يصلح للحكم على تبكير الإشارات أو دقة Ask/Bid.

## 3. الترقية
غيّر فقط:
```bash
ALPACA_STOCK_FEED=sip
ALPACA_OPTIONS_FEED=opra
NEXT_PUBLIC_ALPACA_STOCK_FEED=sip
```
ثم أعد تشغيل التطبيق. لا يلزم أي تعديل في الكود.

## 4. كيف يعمل
- **الأسهم:** اتصال WebSocket واحد مشترك على الخادم (`lib/server/alpacaStockHub.ts`) — الخطة المجانية تسمح باتصال واحد فقط — ويصل للمتصفح عبر SSE من `/api/equities/stream`. صفقات + NBBO Quotes ← تصنيف Quote-Based.
- **الخيارات:** `/api/options/chain/{symbol}` (Snapshots + بيانات العقود: OI والمضاعف) و`/api/options/trades` (صفقات العقود المرشحة).
- Alpaca لا يوفر Quotes تاريخية للخيارات عبر هذا المسار، فصفقات الخيارات تُصنّف بـ Tick Rule (وهذا مُعلَن في الواجهة).
- `/api/providers/status` يعرض حالة المزودين (بدون أي مفاتيح).

## 5. أعطال شائعة
| الرسالة | السبب |
|---|---|
| `NO LIVE DATA` | المفاتيح غير موجودة على الخادم |
| `Alpaca 406: connection limit exceeded` | اتصال آخر بنفس المفتاح مفتوح (تطبيق أو سكربت آخر) |
| `403 … subscription` | طلبت `opra`/`sip` بدون اشتراك مدفوع |
| لا صفقات أسهم | السوق مغلق، أو الرمز غير مدرج في IEX حالياً |
