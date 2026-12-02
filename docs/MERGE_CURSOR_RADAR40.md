# دمج نسخة Cursor (Radar 4.0) — v3.5

## ما نُقل من نسخة Cursor
| الوحدة | الملفات | أين تظهر |
|---|---|---|
| Radar 4.0 (تجميع مبكر قبل الارتفاع، Score 100، توقيت EARLY/PRE-BREAKOUT/BREAKOUT/LATE، أهداف 1–6، 7 حالات تنبيه) | `lib/engine/opportunity40.ts`, `lib/engine/v4/*`, `lib/store/radar40Store.ts` | شاشة **Watch** ← «رادار 4.0» وعلى كل بطاقة |
| الأخبار والمحفّزات | `lib/engine/v4/newsCatalyst.ts`, `/api/news/[symbol]` | Radar 4.0 + ماسح الخيارات (عمود News وتفاصيل العقد) |
| توافق الفريمات (MTF) | `lib/engine/v4/mtfConfluence.ts`, `/api/mtf/[symbol]` | Radar 4.0 + تأكيد السهم في ماسح الخيارات |
| سياق السوق والقطاعات | `lib/engine/v4/marketContext.ts`, `/api/market-context` | Radar 4.0 + قوة السهم مقابل قطاعه |
| محرك المخاطر وحجم المركز | `lib/engine/v4/riskEngine.ts`, `lib/store/riskStore.ts` | «معايرة ومخاطرة» + حساب عدد العقود في تفاصيل العقد |
| اختبار Walk-Forward ومعايرة خارج العينة | `lib/engine/backtest40.ts` | «اختبار تاريخي» |
| مراقبة صحة البيانات | `lib/store/watchdogStore.ts`, `lib/engine/v4/dataQuality.ts` | شريط Watch |
| سلسلة خيارات Yahoo | `lib/server/yahooOptions.ts`, `/api/yahoo/options/*` | تبويب «سلسلة الخيارات (Yahoo)» في Watch فقط — **متأخرة وغير رسمية**؛ ماسح الحيتان يبقى على Alpaca |

## إضافات جديدة في هذا الدمج
- **مواعيد الأرباح** `/api/earnings/[symbol]` (Yahoo calendarEvents، كاش 6 ساعات): أرباح قبل انتهاء العقد ← خطر IV crush في Risk وTrap.
- **توقيت الخبر**: نشاط بعد خبر منشور خلال 6 ساعات ← Early × 0.85 مع ذكر السبب؛ نشاط بدون خبر ← سبب إيجابي «يسبق أي خبر معلن».
- **تأكيد السهم** صار يشمل MTF (12 نقطة) والقوة النسبية مقابل القطاع (6 نقاط).

## ما لم يُنقل (عمداً)
- تغييرات Cursor على نوع `TradeSide` الأساسي (إضافة "unknown") ومحركات الفوتبرنت المرتبطة به — نسختنا تصنّف الصفقات في `lib/marketdata/tradeClassifier.ts` بطريقة مختلفة، ودمج الاثنين يكسر محركات كثيرة.
- اختبار «3-Way Trade Classification» من Cursor لنفس السبب.

## الاختبارات
305 ناجحة (منها اختبارات Cursor للـ Radar 4.0 وBatch A/B/C).
