# v4.1: measure, learn, see more

## Pre-market options session
Since 19 Oct 2026, Cboe C1 trades select single-stock and ETF options from **07:30 to 09:25 ET**, and again 16:00–16:15. The radar handles the sessions as follows:
- **PRE** (07:30–09:25):
  - Scanning, the board and entry signals run. Which names are live is data-driven: a name counts when its chain has today's quotes and volume.
  - The underlying tape (VWAP, ranges) starts at 07:30.
  - Entries are blocked until 07:40, and whenever the spread is wider than 15%. There is no trend-day relaxation.
  - Every signal carries a "Limit orders only" note.
- **GAP** (09:25–09:30): blocked.
- **RTH**: normal rules.

## Paper simulation (`lib/options/paperSim.ts`)
- Every first GO is bought at the ASK. Exit is at the BID, on whichever comes first: target (2×), stop, or a time exit at 15:50 on the 3rd trading day / the day before expiry.
- Features stored with each trade: conviction, confirmations, day type, session, hour, direction, stock, DTE and premium buckets, passed checks, OI-confirmed.
- Stats are broken down by hour, conviction band, day type, session, direction and symbol. The page also shows the profit factor.

## Next-day OI (`lib/options/oiConfirm.ts`)
- Every board entry is watched. The day's volume is kept current. The next day: openedShare = (OI_next − OI_day) / volume.
  - ≥ 50%: opened
  - 15–50%: partial
  - < 15%: closing / day trading
- A confirmed opening gives that contract +6 conviction; a "closing" verdict gives −4.

## Learning (`lib/options/learning.ts`)
- Active after 30 closed paper trades.
- Each feature value has a win-rate lift vs the base rate, shrunk toward the base rate (prior 10). A value needs at least 8 trades to count.
- Conviction adjustment = Σ lift × 40, capped at ±10. The reasons are shown on the card.
- Calibration table: the real win rate per conviction band.

## GEX (`lib/options/gex.ts`, `/api/options/gex/[underlying]`)
- Needs ThetaData (all strikes + OI) and Alpaca for the spot price. Gamma is computed locally.
- Per strike: γ·OI·100·S²·1%, with calls positive and puts negative.
- Levels: call wall, put wall, and the gamma flip (cumulative zero crossing).
- Refreshed every 10 min, in the background, for SPY, QQQ and the board's stocks.
- Shown in the market banner and as entry notes (walls as targets, negative vs positive gamma). These are approximate levels.

## Pre-market scanner (`lib/options/premarket.ts`)
- Runs automatically 04:00–09:30 ET every 5 min, and on demand.
- Universe: the watchlist plus 32 liquid names.
- Score inputs:
  - gap vs yesterday's close
  - pre-market volume vs yesterday's first 30 minutes
  - earnings today
  - yesterday's OI-confirmed openings
  - options already trading pre-market
- One button applies the top 15 as the watchlist. A Telegram summary goes out at 09:00 ET.

## Catalysts (`lib/options/catalysts.ts`)
- FOMC decision days (Fed calendar, revised 12 Nov 2026): 2026-12-09; 2027-01-27, 03-17, 04-28, 06-09, 07-28, 09-15, 11-17. The 2027-10-27 meeting has no decision.
- CPI releases (BLS): 2026-12-10; 2027-01-13, 02-11, 03-10, 04-13, 05-12, 06-10, 07-14, 08-11, 09-14, 10-14, 11-10, 12-10.
- New entries are blocked from 15 min before to 20 min after a release. The board shows today's and tomorrow's events.

# v4.3: deeper learning
- **Price paths.** Every paper trade stores a compact bid path, up to 120 points. A point is added when 2+ minutes pass or the bid moves 3%+.
- **Shadow window.** After a trade exits, its contract keeps being followed for 4 days. This allows counterfactual replays: what a wider stop or a higher target would have done.
- **Board shadows.** Every idea that enters the board is also paper-traded at its ask, with no signal required. These are excluded from GO stats and from learning. The Performance tab compares GO trades with the board shadows. This shows whether the entry signal adds value or is too strict.
- **Exit tuning** (`lib/options/tuning.ts`):
  - Replays 80 combinations: stop 30–70% × target ×1.5–3 × time stop (1 h, 4 h, 1 day, none).
  - Buckets: all trades, premium buckets and DTE buckets. Needs 20+ trades with paths.
  - A combination is suggested when it improves expectancy by 5+ points. Its win rate must stay ≥ 25%.
  - **Apply** uses it for new entry signals and paper trades. The most specific applied bucket wins: DTE, then premium, then all.
- **Model** (`lib/options/learning.ts`):
  - Features: hour, stock, day type, session, direction, DTE, premium and OI-confirmed. Also each analyst check passed / not passed, and the interactions direction×day type, direction×time of day and direction×session (counted at half weight).
  - Recency: a trade's weight halves every 20 days.
  - Check weights: win rate when a check passes vs when it fails. A check that separates winners gets a positive lift automatically.
  - **Auto-blocks:** a condition becomes an entry block when it has n ≥ 15, a win rate at least 20 points below base and an average return of −10% or worse. The block can be turned off in the Performance tab.
  - **Learning journal:** the start of learning, new or lifted blocks, check weights changing sign, and exit rules applied or reverted.

## v4.10 — إصلاح محاكاة الصفقات (من مراجعة أداء 2026-12-08)

**1) إيقاف كاذب على أسعار ما قبل الافتتاح.** عند 07:30 نيويورك تُفتح عقود بعض الأسهم بعروض شراء صفرية
أو فروق هائلة (bid 0 والمتوسط 2.35 مثلاً)، فكانت المحاكاة تغلق الصفقات «وقف» عند 0. الآن:
- السعر يُقبل فقط إذا كان bid > 0 والفرق (ask−bid)/mid ≤ 50% في الجلسة و ≤ 25% خارجها.
- المسار المحفوظ (للتعلم والضبط) لا يسجل إلا الأسعار السليمة.
- ترحيل لمرة واحدة يعيد فتح الصفقات المغلقة على سعر مكسور (18 صفقة في البيانات المرسلة، منها 2 GO).

**2) صفقات GO توقفت عن التحديث.** المحرك يتتبع فقط العقود داخل فلاتر المسح، فالعقود المتابعة التي خرجت منها
(أو قلّ أجلها عن حد DTE) لم تعد تصلها أسعار. الآن:
- الأسعار للصفقات وفحوص OI تأتي من كل رد سلسلة مباشرة (ذاكرة أسعار لمدة 10 دقائق).
- الخادم يوسّع نطاق DTE تلقائياً ليشمل العقود المتابعة فقط.
- الصفقات المفتوحة أولاً في قائمة المتابعة، وفحوص OI الأقدم من 4 أيام تُستبعد.

## v4.11 — الزيرو جاما (نقطة الانقلاب) بالطريقة الصحيحة

كانت «الانقلاب» تُحسب من المجموع التراكمي لـ GEX حسب الـ strike، فتعطي أحياناً مستوى بعيداً بلا معنى
(NVDA عند 133 → انقلاب 69.41) بسبب عقود بوت عميقة جداً.
الآن: يُعاد حساب جاما كل عقد (Black-Scholes بـ IV وأجله) عند أسعار افتراضية حول السعر (±15%)، ويُختار
السعر الذي يتغير عنده إجمالي GEX من موجب لسالب الأقرب للسعر الحالي. إن لم يتغير الإشارة داخل النطاق يظهر «—»
ويُحدد النظام (إيجابية/سلبية) من GEX عند السعر الحالي.

## v4.12 — استخدام الزيرو جاما في القرار

1. **تنبيه العبور:** عندما يعبر السهم الزيرو جاما (بهامش 0.1% لتجنب التذبذب) يصل تنبيه صوتي + إشعار + تيليجرام:
   تحت = جاما سلبية (الحركات تتضخم)، فوق = جاما إيجابية (الحركات تُكبح).
2. **في قوة الفرصة:** تحت الزيرو جاما: البوت +6 والكول −4. فوقه: أي فكرة ملاصقة لجدارها (≤0.6%) −8 لأن مساحة الحركة محدودة.
   يظهر السبب في سطر الإشارة ومخاطر العقد.
3. **في التعلّم:** خاصية جديدة «منطقة الجاما» (تحت/فوق/غير محسوبة) و«الاتجاه × الجاما» تُسجل مع كل صفقة،
   فيقيس النموذج مع الوقت هل هذا التعديل يرفع النجاح فعلاً — وإن لم يفعل يصححه.

## v4.18 — حفظ الصفقات والتعلم في ملفات على الجهاز

- صفقات المحاكاة والتعلم (oft-learn-v1) وقائمة الفرص اليومية (oft-top10-v1) تُحفظ الآن في ملفات JSON داخل مجلد
  `data/` في مجلد المشروع (أو المجلد المحدد في SOF_DATA_DIR)، إضافة لنسخة المتصفح.
- عند الفتح: الملف هو المرجع إن وُجد. أول تشغيل بعد التحديث ينسخ بيانات المتصفح الحالية إلى الملف تلقائياً.
- الكتابة بعد ثانيتين من آخر تغيير، وعند إغلاق الصفحة. كتابة آمنة (ملف مؤقت ثم استبدال).
- نسخة احتياطية يومية في `data/backups/` (آخر 14 يوماً).
- المجلد مستثنى من Git. لمشاركة البيانات بين جهازين: اجعل SOF_DATA_DIR مجلداً متزامناً (OneDrive مثلاً) — ولا تشغّل الجهازين معاً.
- ملاحظة: على Render (أو أي استضافة بلا قرص دائم) تُمسح الملفات عند إعادة التشغيل.
