# Top-10 board & options analyst (v3.8)

## Analyst — how a contract is judged
Every active contract is checked with six questions and a risk review, and gets a conviction score from 0 to 100:

| Question | Max points | Inputs |
|---|---|---|
| Is this new money? | 25 | Vol/OI, volume vs the contract's own baseline, premium anomaly |
| Bought or sold? | 15 | Buy share of the last 15 min (real with trade prints, **estimated** on snapshot plans) |
| Does the stock agree? | 15 | Underlying confirmation, multi-timeframe bias, equity flow |
| Easy to trade? | 15 | Spread, bid present, contract quality |
| Is the needed move realistic? | 15 | Breakeven move vs the move implied by IV before expiry |
| Is the timing right? | 10 | Activity phase; how far the premium already ran since the activity began |
| Risks | penalties | Trap, earnings before expiry, theta burn, delta < 0.08, < 2 DTE, market regime |
| Strikes clustered together | +3 to +5 | Unusual activity on nearby strikes in the same direction |

Verdicts:
- **READY**: conviction 70 or more and no failed check.
- **AVOID**: any of these:
  - trap risk
  - wide spread or no bid
  - real selling
  - needed move more than 2.5× the expected move
  - exhausted
  - conviction below 35
- **WATCH**: everything else.

For the best contract of each stock and direction, it explains **why this strike/expiry** beat the others (spread, needed move, new money, buy share, trap signals).

## Daily Top-10
- Built only from live (non-TEST) data during 09:30–16:00 New York time. Saved for the whole day.
- One idea per stock and direction. A clearly stronger strike of the same idea upgrades the entry (+5).
- At most 2 entries per stock. An idea needs conviction 55+ to enter.
- When the list is full, a newcomer replaces the weakest entry only if it is 5+ points stronger. An AVOID entry counts at half strength.
- The board tracks each contract's performance since it entered (mid price): now and best.
- The **Removed** list keeps the entries that left today, with the reason.
- The archive keeps the last 10 days.
- Telegram sends a message on each change (on/off toggle on the page).

## Estimated buy/sell (snapshot plans)
For each snapshot volume increase, the app checks where the latest print sat inside the bid/ask:
- top quarter of the spread → buy
- bottom quarter → sell
- otherwise → neutral

It is only applied when the print is new since the previous snapshot. Estimated values are shown with `~`. They are never mixed into the quote-classified ask-side statistics, and they carry less weight in the analyst.

## Locally computed IV / greeks
Black-Scholes values computed from the quote mid, the underlying price and DTE (r = 4%). A price outside model bounds returns no value instead of a guess. This approximation is accurate enough for choosing a strike. It is less precise for very cheap contracts, where a one-cent tick moves IV a lot.

## Entry signal (v3.9)
Each Top-10 idea gets a state:
- **WAIT**: the trigger hasn't been reached.
- **ARMED**: within 0.35% of the trigger, or crossed it but something is missing.
- **GO**: all of these at once:
  - the trigger has been crossed
  - 4 of 5 confirmations, or all but one of the known ones when data is missing (minimum 3)
  - reward:risk of 1.6 or more at the ask
- **MISSED**: the contract ask is above the max entry price (1.25× the mid when it joined the board, or the plan's entryHi if higher). Don't chase.
- **BLOCKED**: one of these times:
  - before 09:40 NY
  - after 15:30 for contracts with DTE < 2
  - after the close
  - the day before earnings

Triggers are levels on the underlying, built from Yahoo 5-minute regular-session bars, with the live Alpaca price when available:
- **Call below VWAP**: reclaim VWAP.
- **Call above VWAP**: break the 15-minute high (or the day high if it is within 0.4%).
- **Puts**: the mirror image.

Invalidation: VWAP or the opposite side of the 15-minute range.

Confirmations:
- new money on the contract
- buy-side execution (≥ 55%)
- live stock flow imbalance in the trade's direction (±0.1)
- right side of VWAP
- market regime not against the trade

Contract stop: 50% of the entry mid (60% when DTE < 7). Target: 2×. Position size = dollar risk ÷ ((ask − stop) × 100), with the dollar risk set on the page.

The first GO is recorded (time and ask) and sent to Telegram. The board then tracks the performance since that signal.

Budget cap: ideas whose ask is above **$2.00** ($200 per contract) never enter the Top-10.

## v4.0: board size, price cap, live prices, market day type
- **Board size:** 10, 20, 30 or 50 (default 50). Above 10, each expiration of a stock+direction is a separate idea. The cap per stock is round(N/8) (6 on a 50-board).
- **Max contract price:** set on the page, per share; ×100 is the cost per contract. Default $2.00. A notice appears when the scanner's price range is narrower than this cap.
- **Live prices:** the chain request carries `keep=` with the board's contracts and each stock's 40 strongest tracked contracts. These come back even after their price leaves the scan range. Before this, their price froze once they left the range. Each row shows its price, the cost per contract and the age of the last update; it turns red after 3 minutes.
- **Market day type** (SPY, QQQ, IWM plus the watchlist share below VWAP):
  - Each index gets votes for its VWAP side, an opening-range break and a ±0.5% change.
  - TREND_DOWN / TREND_UP: at least 2 indices have 2 or more votes in the same direction, and the breadth is at least 60% on that side (when known).
  - Effects on a trend day:
    - counter-trend entries are BLOCKED, and their conviction is −15 with a risk note
    - with-trend entries get +8 conviction, start 5 minutes after the open, and need one confirmation less
  - A banner shows the day type and the index reads. It offers to add SPY/QQQ to the watchlist.
  - Sound, browser notification and Telegram once per day per kind.
- **GO alerts:** chime, browser notification and Telegram.

## v4.4: Fibonacci and diversification
- **Fibonacci** (`lib/options/fibonacci.ts`): uses the latest impulse leg of today's session (session high/low and their order). The leg must span at least 0.6%.
  - **Continuation** (put on a down leg, call on an up leg):
    - Confirmed when price is in the 0.382–0.618 golden zone, or after a light pullback (0.1–0.382).
    - Not confirmed when price is at the end of the leg (chasing) or beyond 0.786 (the leg is broken).
    - Targets: the end of the leg, then the 1.272 extension.
  - **Counter-trend:** confirmed only after reclaiming 0.618. Weak under 0.382.
  - It is the 6th confirmation; the GO rule stays at 4 confirmations.
- **Diversification** (`lib/options/portfolio.ts`, `lib/options/sectors.ts`): new GO signals are checked against the open GO paper book, strongest first.
  - Defaults:
    - 1 position per stock
    - 2 per cluster
    - 8 open in total
    - at most 75% in one direction (90% on trend days, only applied from 4 positions)
    - open risk up to 6× the risk per trade
  - A blocked signal shows the reason. All limits can be edited on the board.

## v4.6 — تصميم «غرفة القيادة» (شكل فقط، بدون تغيير منطق)

- ثيم «أسود وذهبي» للرادار: الذهبي لإشارات الدخول فقط، الأخضر/الأحمر للربح والخسارة والاتجاه فقط.
- خط IBM Plex Sans Arabic للنصوص و IBM Plex Mono للأرقام (أعمدة مصطفة).
- شريط السوق: بطاقة اتجاه اليوم مع مقياس القوة + بطاقات SPY/QQQ/IWM بخط حركة لحظي + اتساع السوق + شرائح الجاما.
- «ادخل الآن»: بطاقات كبيرة (حلقة القوة، خط سعر العقد، أقصى دخول/وقف/هدف، نقاط التأكيدات، السبب، العقود والتكلفة)، الأولى تنبض.
- «قريبة من الدخول»: شريط يمتلئ كلما اقترب السهم من مستوى الدخول.
- عمود جانبي: صفقات المحاكاة بشريط وقف→هدف، مربعات التنويع بالقطاعات، المواعيد المؤثرة.
- وضع «تركيز / محلل» (يُحفظ): التركيز يخفي الفلاتر والجداول وأدوات المحلل ويطوي الإعدادات.
- تنقل مقسوم: 3 وجهات رئيسية + «أدوات المحلل»، وعداد ذهبي لإشارات «ادخل» على التبويب.
- يحترم إعداد تقليل الحركة في الجهاز، ومتجاوب للجوال.

## v4.7 — إصلاح بيانات الموجات + توحيد التصميم على كل الشاشات

**إصلاح بيانات (مهم):** محركات الموجات (Pivot / Smart Money …) كانت قد تعرض مستويات رمز آخر (≈43,000 على NVDA).
السبب: عند تبديل السوق/الرمز تصل صفقات من الاتصال القديم قبل إغلاقه، فتُبنى شموع بأسعار الرمز السابق وتُحفظ في
ذاكرة التبويبات (IndexedDB) تحت الرمز الجديد، ثم تُستعاد في كل فتح.
- إسقاط أي صفقة/دفعة من اتصال لم يعد يطابق الرمز أو السوق المعروض.
- مفتاح ذاكرة جديد (V2) يُسقط اللقطات القديمة الملوثة.
- رفض لقطة لا تتسق شموعها مع السعر (±35%)، وعدم حفظ لقطة غير متسقة.
- عند وصول تاريخ الرمز الحقيقي (Yahoo/Binance) تُحذف الشموع والسعر غير المتسقين معه.
- المحركات تحلل فقط الشموع المتسقة مع السعر الحي.

**التصميم:**
- ثيم Obsidian Gold افتراضي للتطبيق كله (يمكن الرجوع لـ Midnight من قائمة Panels).
- إصلاح ظهور % و+ والأرقام داخل النص العربي (كانت تظهر مقلوبة مثل «%صاعد 87»).
- شاشة الموجات: عدّاد «توافق المحركات» (صعود/هبوط/محايد + نقطة لكل محرك)، مراحل SMC مرة واحدة فقط،
  المحركات الهادئة تُطوى في شرائح وتظهر تلقائياً عند الجاهزية، بطاقة الاتجاه مختصرة عند عدم وجود ميل،
  تجميع إشارات Wave Vision المتكررة «×N»، وسلّم مستويات Pivot مع موقع السعر الآن.
- شريط الأدوات العلوي: إزالة زر Contribute ونقل الثيم إلى قائمة Panels، والتسميات تتحول لأيقونات قبل الالتفاف.

## v4.8 — تحسين شاشة Watch 20

- الترجيح: «هابط 75%» تظهر صحيحة (كانت «%75»)، مع شريط صغير لقوة الترجيح.
- عمود الخيارات: «قوة الصيد · كول/بوت النسبة · 🐋» بدل «3 · C0%»، و«متوازن» عند عدم سيطرة طرف.
- عمود الخبر: «إيجابي/سلبي/خبر + الساعات» بنقطة ملونة بدل «+ 0h / ? 2h».
- رادار 4.0: شارة ذهبية للدرجة 75+ وذهبية فاتحة 55+.
- الحالة: عمود أعرض، النص الكامل عند المرور، وتمييز الصفوف التي فيها تنبيه.
- عمود السهم ثابت عند التمرير الأفقي، ومسافة سفلية حتى لا تغطي نافذة صفقات المحاكاة آخر الصفوف.
- ألوان الجدول من الثيم الموحد.

## v4.9 — الاختبار التاريخي (Radar 4.0) أوضح وأدق

- **إصلاح قراءة الأرقام:** القيم المركبة («Sharpe / PF / Max DD») كانت تظهر بترتيب معكوس في الواجهة العربية
  فيُقرأ أقصى تراجع 20.55% كأنه شارب. كل مقياس الآن في سطر مستقل باسم عربي وقيمة معزولة.
- **درجة الاكتشاف المبكر** تُقرّب نحو 50 عندما تكون الصفقات قليلة (n/(n+15))، فلا تحصل صفقتان على 96/100. الدرجة الخام في التلميح.
- **الحركات الكبيرة الفائتة:** تُحسب الآن الحركات الصاعدة والهابطة (كانت الصاعدة فقط)، وتُعد ملتقطة إذا سبقتها إشارة بنفس الاتجاه
  في نفس الشمعة أو قبلها بشمعتين، وتُحسب حتى في الشموع التي لم ينتج فيها المحرك تقريراً.
- شارة «عينة صغيرة» لأي بطاقة أقل من 20 صفقة، وصندوق «القراءة» بملخص عربي للنتيجة.
- أسماء ظاهرة للمدخلات (حد الدرجة، مدة الاحتفاظ، الانزلاق) وخيار 5 سنوات لعينة أكبر.

## v4.13 — ماسح الخيارات في تبويب مستقل + Alpaca افتراضياً

- زر «🐋 ماسح الخيارات» يفتح الرادار في تبويب جديد على العنوان /options، ولا يعيد تحميل الصفحة الحالية.
  الشاشة الرئيسية تتابع صفقات المحاكاة وقائمة الفرص من التبويب الآخر تلقائياً.
- مصدر بيانات الأسهم الافتراضي أصبح Alpaca (عند ضبط NEXT_PUBLIC_ALPACA_ENABLED=true والمفاتيح)، بدل Yahoo Demo.
  الأسهم الدولية (مثل *.SA) تبقى على Yahoo لأن Alpaca لا يغطيها.

## v4.15 — كفاءة بين التبويبات وخارج الجلسة

- عمود «الخيارات» في Watch 20 يعود للعمل: تبويب الماسح (/options) يبث ملخصاً صغيراً لكل سهم (قوة الصيد، كول/بوت، العقود غير الطبيعية،
  تدفق السهم) كل 5 ثوانٍ كحد أقصى عبر BroadcastChannel، والتبويب الرئيسي يستخدمه إذا لم يكن الماسح يعمل فيه. يُتجاهل بعد 3 دقائق من التوقف.
- خارج الجلسة العادية مع Alpaca IEX: شارة «قبل الافتتاح / بعد الإغلاق · Yahoo» بجانب السعر تعرض السعر المجمّع من كل البورصات
  (يتحدث كل 30 ثانية) — للعرض فقط ولا يدخل في الشموع أو المحركات.

## v4.16 — كشف توقف البث الحي

- إذا لم تصل صفقة من Alpaca لأكثر من 90 ثانية أثناء الجلسة، أو أبلغ الاتصال عن خطأ، تظهر بجانب السعر شارة حمراء
  «⚠ البث الحي متوقف · منذ …» مع السبب بالعربي (مثل: المفاتيح مستخدمة في جهاز آخر — الخطة المجانية تسمح باتصال واحد).
- في هذه الحالة تظهر شارة Yahoo بالسعر الحالي حتى في الجلسة العادية (للعرض فقط).
- للتشخيص: افتح localhost:3000/api/providers/status لرؤية حالة اتصال Alpaca.

## v4.17 — إصلاح «Alpaca 405: symbol limit exceeded»

خطة Alpaca المجانية تحدد عدد الاشتراكات في البث (كل رمز × قناة صفقات/عروض). التطبيق كان يطلب 17 رمزاً × صفقات + عروض = 34،
فيرفض Alpaca الطلب كله ويتوقف البث حتى للسهم المفتوح.
الآن يخطط الخادم الاشتراكات داخل الحد (ALPACA_SYMBOL_LIMIT، افتراضي 30):
1) السهم المفتوح في الشارت: صفقات + عروض أولاً.
2) باقي أسهم القائمة: صفقات فقط.
3) ما يتبقى من الحد: عروض للأسهم الأخرى.
ما يتجاوز الحد يبقى على Yahoo. إن رفض Alpaca مرة أخرى (405) يقل الحد تلقائياً ويُعاد الاشتراك.
حالة التوزيع تظهر في /api/providers/status (trades / quotes / notStreamed).

## v4.19 — إزالة انحياز البوت + سجل التعديلات

- اختبار على أسعار حقيقية (ThetaData) أظهر أن 32 من 33 صفقة ورقية كانت Put.
- تعديل الجاما السلبية كان ثابتاً لصالح البوت (+6 للبوت و−4 للكول). أصبح محايداً (0 للاتجاهين)، لأن الجاما السلبية تضخّم الحركة في الاتجاهين. الاتجاه يقرره الآن نوع اليوم وما يتعلمه النموذج من «النوع × الجاما».
- تُبقى غرامة الجدار في الجاما الإيجابية كما هي.
- كل فكرة وصفقة ورقية تحمل `adj`: الثقة الأساسية، وتعديل OI، وتعديل التعلّم، وتعديل الجاما، وتعديل نوع اليوم. هذا يسمح بمعرفة مصدر أي انحياز لاحقاً.
- ملف الأداء المصدَّر يعرض `callPutBalance` (عدد الكول والبوت في GO وboard).

## v4.20 — مراجعة قبل يوم التداول

- **تقويم السوق:** أُضيفت عطلات NYSE وأيام الإغلاق المبكر (24 ديسمبر الساعة 13:00).
  - يوم العطلة لا يُحسب جلسة، ولا يُعدّ ضمن أيام الاحتفاظ بالصفقة.
  - في يوم الإغلاق المبكر يحدث خروج الوقت قبل 13:00 بعشر دقائق.
- **صفقة بلا سعر صالح:** لم تعد تُغلق بالوقت عند صفر، وهو ما كان يسجّل خسارة 100% وهمية. تبقى مفتوحة حتى يصل سعر حقيقي أو ينتهي العقد.
- **ماسح واحد في المتصفح:** إذا كان الماسح يعمل في تبويب آخر، يرفض التبويب الثاني التشغيل، ويتوقف إن اكتشف ذلك أثناء العمل. هذا يمنع تكرار الصفقات والتنبيهات وتسابق الحفظ.
- **الحفظ في ملف:**
  - تفوز النسخة الأحدث، من الملف أو من المتصفح، بمقارنة وقت التعديل.
  - لا يُكتب فوق الملف إلا إذا كان غير موجود فعلاً (404)، ولا يُكتب عند خطأ مؤقت.
  - يُحفظ كل 10 ثوانٍ على الأقل حتى مع التحديث المستمر.
  - اسم الملف المؤقت فريد لكل عملية حفظ، وعلى Windows يُكتب الملف مباشرة إذا تعذّر الاستبدال.
- **نص تنبيه الجاما:** «الأفضلية للبوت» صار «الحركات تتضخم في الاتجاهين»، تماشياً مع v4.19.

## v4.21 — أقوى متحركي ما قبل الافتتاح يدخلون الفحص

- فحص ما قبل الافتتاح يرتّب نحو 30 سهماً، لكن صيد العقود كان يعمل على قائمتك فقط. لذلك سهم قوي مثل AVGO لا تُفحص عقوده إلا إذا كان في القائمة.
- الآن تُضاف أقوى 3 متحركين في اليوم إلى فحص السلاسل، بشرط: تقييم 35 أو أكثر، واتجاه واضح، وألا يكون السهم في القائمة أصلاً.
- الإضافة لليوم فقط ولا تُحفظ في قائمتك. تظهر تحت قائمة الأسهم بعبارة «مضاف اليوم تلقائياً».

## v4.22 — إصلاح فقدان الصفقات + استرجاعها

- **السبب:** مع الحفظ في ملف (منذ 4.18) صار تحميل البيانات غير فوري. خلال الثواني الأولى بعد فتح الصفحة يكون المخزن فارغاً، فإذا حدث أي تغيير (فكرة جديدة في اللوحة، فحص OI…) حُفظت الحالة الفارغة فوق الصفقات المحفوظة، في المتصفح وفي الملف معاً.
- **الإصلاح:** لا يُحفظ أي شيء لمفتاح معيّن قبل أن يكتمل تحميله في نفس التبويب.
- **الاسترجاع:** زر «⬆️ استيراد / استرجاع» في صفحة الأداء.
  - يقبل ملف تصدير `sof-performance-….json` أو نسخة احتياطية من `data/backups/oft-learn-v1-YYYY-MM-DD.json`.
  - يدمج الصفقات مع الموجود ولا يحذف شيئاً. إذا وُجدت نفس الصفقة في الطرفين، يحتفظ بالنسخة الأحدث أو المغلقة.
  - ملفات التصدير الأقدم من 4.10 تُصلح فيها الخروجات التي حدثت على أسعار ما قبل الافتتاح المعطوبة.

## v4.23 — الرهانات المستقلة (منع تكرار نفس الرهان)

- **حد التركيز:** صفقتان مفتوحتان كحد أقصى لكل سهم واتجاه (مثلاً SPY بوت)، في GO وفي اللوحة كلٌّ على حدة. عشرة عقود SPY بوت في نفس الساعة رهان واحد على هبوط SPY.
- **الإحصاءات:** صفحة الأداء تعرض «رهانات مستقلة · نجاح». الصفقات على نفس السهم ونفس الاتجاه في نفس اليوم تُحسب رهاناً واحداً، والتنبيه يظهر عندما تكون أغلب الصفقات مكررة.
- **التعلّم:** صفقات نفس الرهان تتقاسم صوتاً واحداً (الوزن ÷ عدد صفقات الرهان)، فصباح هبوط واحد لا يعلّم النموذج نفس الدرس عشر مرات.
- **تقرير الإشارات:** صار مجمّعاً حسب الرهان افتراضياً. يعرض عدد العقود، ونتيجة أول عقد ظهر (الأصدق)، والوسيط، والأفضل. اضغط على الرهان لترى عقوده.
- **التصدير:** يتضمن `independentBetsGo`.

## v4.24 — يتعلم من السوق الحي + حماية رأس المال

1. **اختبار A/B للعقد:**
   - مع كل صفقة «ادخل» تُفتح صفقات ظل (`source: "ab"`) على نفس السهم والاتجاه والانتهاء: عند السعر (Δ0.40–0.60)، وقريب (Δ0.25–0.40)، ورخيص (Δ0.08–0.25)، بنفس نسب الوقف والهدف.
   - النتائج في جدول بصفحة الأداء، ومعها الفرق المزدوج مقابل عقد الكاشف.
   - صفقات الظل لا تدخل التعلّم ولا إحصاءات «ادخل».
2. **مقارنة طرق الخروج على مسارات الأسعار المسجلة:**
   - الفعلي، والقاعدة الحالية.
   - نصف عند الدبل مع وقف متحرك 30%.
   - خروج 15:45 من نفس اليوم.
   - هدف 3×.
   - وقف متحرك 40% بلا هدف.
3. **مدير مخاطر يومي:**
   - حد خسارة يومي، الافتراضي 300$، يشمل المحقق والمفتوح.
   - أقصى رهانات مفتوحة، الافتراضي 4.
   - عقدان عند قوة 85 أو أكثر.
   - الإشارة التي تتجاوز الحد تظهر «محجوبة» مع السبب، وشريط المخاطرة يظهر في بطاقة صفقات المحاكاة.
4. **عكس السوق:** الصفقة تحفظ `tape` (مع السوق، أو عكسه، أو محايد) حسب نوع اليوم، وتظهر شارة «⚠ عكس السوق».
5. **حالة الحفظ:** شارة «💾 محفوظ · قبل X ث · N صفقة» في رأس الرادار. يُكتب تصدير كامل أسبوعياً تلقائياً في `data/exports`، ويُحتفظ بآخر 12 ملفاً.
6. **تقرير تيليجرام اليومي:** يعرض الرهانات المستقلة، وصفقات «ادخل» اليوم محسوبة بالرهانات.

## v4.25 — إنهاء طغيان SPY

- **فكرة واحدة لكل سهم واتجاه في أي حجم للوحة:**
  - **السبب:** اللوحات الأكبر من 10 (الافتراضي 50) كانت تعتبر كل انتهاء فكرة مستقلة، وتسمح بحتى 6 أفكار للسهم الواحد. SPY وQQQ لهما انتهاء كل يوم، فأخذا أغلب المقاعد، بينما للأسهم انتهاء أسبوعي واحد أو اثنان.
  - **الإصلاح:** الانتهاء الآن مجرد اختيار للعقد داخل الفكرة. الحد فكرتان لكل سهم (كول وبوت).
- **عدالة التتبع:** لا يأخذ سهم واحد أكثر من ربع خانات التتبع (375 من 1500)، فلا تُحرم الأسهم المتأخرة في القائمة.
