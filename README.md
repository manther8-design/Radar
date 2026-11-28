# Stock Order Flow Terminal (stockflow)

نسخة من [order-flow-screener](https://github.com/zadescoxp/order-flow-screener) موجّهة **للأسهم** — Footprint، Time & Sales، CVD، Order Book، إشارات Scalp/Swing، وخطط صفقة (دخول/وقف/5 أهداف).

الوضع الافتراضي: **Stocks** (NVDA).

## التشغيل

```bash
npm install
cp .env.example .env.local   # اختياري للمفاتيح
npm run dev
```

افتح http://localhost:3000

`npm run dev` يستخدم **Webpack** افتراضياً (يعمل على Windows).  
إذا ظهر خطأ Turbopack / `next-swc.win32`، لا تستخدم `--turbopack` — نفّذ:

```bash
rmdir /s /q node_modules
del package-lock.json
npm install
npm run dev
```

### بيانات حية (موصى بها)

في `.env.local`:

```bash
NEXT_PUBLIC_FINNHUB_API_KEY=your_finnhub_key
NEXT_PUBLIC_POLYGON_API_KEY=your_polygon_key
```

- **Finnhub** أو **Polygon** → شريط صفقات أمريكي حي  
- بدون مفتاح → **Yahoo Demo** (طباعات تدريبية)  
- الرموز الدولية مثل `BRBI11.SA` تبقى على Demo  

التفاصيل: [docs/DATA_PROVIDERS.md](docs/DATA_PROVIDERS.md) · قائمة **Feed** داخل الترمينال.

## الأسواق

- **Stocks** — أسهم (الافتراضي) + اختيار المزود من قائمة Venue  
- Perp / Spot — كريبتو  
- FX — فوركس عبر Finnhub  

## ملاحظة

أداة تحليل فقط — لا تنفّذ صفقات. ليست توصية استثمارية.
