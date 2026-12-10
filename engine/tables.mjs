// مستخرج جداول النشرة: صفوف نسب التغير بتتقرا من نص الصفحة نفسها، فالرقم اللي بيتحط في
// البريف هو نفسه اللي مطبوع على الصفحة — مفيش رقم من غير صفحة مقروءة.
const MARKS = /[\u202a-\u202e\u200e\u200f\u2066-\u2069]/g;

// صف الجدول في نص النشرة: الاسم اللاتيني، نسبة سنوية، نسبة شهرية، سعر سنة فاتت،
// سعر الشهر ده، سعر الشهر اللي فات، الوحدة، الاسم العربي.
const ROW = new RegExp(
  String.raw`([A-Z][A-Za-z0-9 .,'’%()/&–\-]{2,70}?)\s+` +
  String.raw`([)(]*\d+(?:\.\d+)?[)(]*)\s+([)(]*\d+(?:\.\d+)?[)(]*)\s+` +
  String.raw`(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+` +
  String.raw`([^\s]{1,16})\s*/\s*([\u0600-\u06FF][\u0600-\u06FF\s\u0640()٪0-9.\-]{2,60}?)(?=\s+[A-Z]|\s*$)`,
  'g',
);

const HEADER = new Set(['Commodity', 'Prices', 'Prices in pounds', 'Change', 'Unit', 'Month']);

function num(raw) {
  const neg = String(raw).trim().startsWith(')');
  const v = Number(String(raw).replace(/[)(]/g, ''));
  return neg ? -v : v;
}

// الوحدة زي ما النشرة بتطبعها بالظبط. «850جم» معناها العلبة ٨٥٠ جم، مش جرام واحد —
// الغلط هنا بيعمل سعر بالجرام ويبان صح، وده أسوأ من رقم ناقص.
export const UNIT_OK = /^جنيه\/(كجم|بالواحدة|زوج|[\d٠-٩]+ (جم|قطع))$/;

function unitOf(tok) {
  const t = String(tok || '');
  if (/^k\.?g$/i.test(t) || t.startsWith('كجم')) return 'جنيه/كجم';
  const grams = /^(\d+)\s*جم/.exec(t) || /^(\d+)\s*gram/i.exec(t);
  if (grams) return `جنيه/${grams[1]} جم`;
  const pieces = /^(\d+)\s*(قطع|pieces)/i.exec(t);
  if (pieces) return `جنيه/${pieces[1]} قطع`;
  if (/قطع|pieces/i.test(t)) return 'جنيه/قطعة';
  if (/single/i.test(t)) return 'جنيه/بالواحدة';
  if (/pair/i.test(t)) return 'جنيه/زوج';
  if (/جم|gram/i.test(t)) return 'جنيه/جم';
  return 'جنيه/وحدة';
}

// لقطة مقترحة بالكلمة المفتاحية — قالب ثابت، مش رأي موديل.
const SHOT_RULES = [
  [/دجاج|فراخ/, 'طبق فراخ مشوية على ترابيزة مطبخ'],
  [/لحم|بقري|جاموسي|ضأن/, 'إيد بتقطع لحمة على لوح تقطيع'],
  [/سمك|بلطى|أسماك/, 'سمك على تلج في السوق'],
  [/لبن|حليب/, 'كيس لبن على باب الثلاجة'],
  [/جبن|زبدة|بيض/, 'طبق جبن أو بيض على فطار'],
  [/أرز|مكرونة|دقيق|قمح/, 'كيس أرز أو دقيق في إيد'],
  [/سكر|عسل|مربى|شاي/, 'كيس سكر على رف البقالة'],
  [/عدس|فول|فاصوليا|بقول/, 'كيس بقول مفتوح على ترابيزة'],
  [/طماطم|خضار|بصل|بطاطس/, 'خضار في سبت سوق'],
  [/زيت|سمن/, 'زجاجة زيت على رف البقالة'],
];

export function shotFor(item) {
  const hit = SHOT_RULES.find(([re]) => re.test(String(item || '')));
  return hit ? hit[1] : `لقطة قريبة على ${item} في السوق`;
}

export function extractPriceRows(doc, offset = 4) {
  const rows = [];
  const pages = doc.pages || [];
  pages.forEach((rawPage, i) => {
    const pdfPage = i + 1;
    const flat = String(rawPage || '').replace(MARKS, '').replace(/\s+/g, ' ').trim();
    if (!flat || !/[A-Za-z]{3}/.test(flat)) return;
    for (const m of flat.matchAll(ROW)) {
      const [, en, yy, mm, p25, p26, pPrev, unitTok, ar] = m;
      const name = String(en).trim();
      if (HEADER.has(name)) continue;
      const value = Number(p26);
      const prev = Number(pPrev);
      const ago = Number(p25);
      if (!Number.isFinite(value) || value <= 0 || value > 100000) continue;
      const yoy = num(yy);
      const mom = num(mm);
      rows.push({
        item: String(ar).replace(/\s+/g, ' ').replace(/^(كجم|جم|بالجنيه|بالواحدة|لتر)\s+/, '').replace(/\s+\d+$/, '').trim(),
        en: name,
        value,
        unit: unitOf(unitTok),
        month: null,
        mom: Math.abs(mom),
        momDir: mom < 0 ? 'decrease' : 'increase',
        yoy: Math.abs(yoy),
        yoyDir: yoy < 0 ? 'decrease' : 'increase',
        prevValue: Number.isFinite(prev) ? prev : null,
        yearAgoValue: Number.isFinite(ago) ? ago : null,
        page: pdfPage - offset,
        pdfPage,
        shot: shotFor(ar),
        fromPageText: true,
      });
    }
  });
  // نفس البند ممكن يظهر في أكتر من صفحة؛ بناخد أول ظهور ونبني عليه.
  const seen = new Set();
  return rows.filter((r) => {
    const k = `${r.item}|${r.value}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// أسعار الفايدة من بيان البنك المركزي: الرقم بيتقرا من نص الصفحة اللي فيه.
// بيان لجنة السياسة النقدية بيسرد الأسعار في جملة واحدة بالترتيب: إيداع، إقراض،
// العملية الرئيسية. القراءة لازم تكون بالترتيب ده، وإلا كل الأسعار بتاخد أول رقم.
const RATE_LIST = /overnight deposit rate[\s\S]{0,160}?(\d+(?:\.\d+)?)\s*percent,\s*(\d+(?:\.\d+)?)\s*percent,?\s*and[\s\S]{0,80}?(\d+(?:\.\d+)?)\s*percent/i;
const RATE_DISCOUNT = /discount rate[\s\S]{0,80}?(\d+(?:\.\d+)?)\s*percent/i;

export function extractRates(doc) {
  const out = [];
  const pages = doc.pages || [];
  const push = (item, value, pageNo) => {
    if (!Number.isFinite(value) || out.some((r) => r.item === item)) return;
    out.push({
      item, value, unit: '%', page: pageNo, pdfPage: pageNo,
      asOf: '', source: 'البنك المركزي المصري — بيان لجنة السياسة النقدية',
      fromPageText: true, shot: 'شاشة موبايل فيها كشف حساب بنكي',
    });
  };
  pages.forEach((rawPage, i) => {
    const flat = String(rawPage || '').replace(MARKS, '').replace(/\s+/g, ' ').trim();
    const list = RATE_LIST.exec(flat);
    if (list) {
      push('سعر الإيداع لليلة واحدة', Number(list[1]), i + 1);
      push('سعر الإقراض لليلة واحدة', Number(list[2]), i + 1);
      push('سعر العملية الرئيسية', Number(list[3]), i + 1);
    }
    const disc = RATE_DISCOUNT.exec(flat);
    if (disc) push('سعر الخصم', Number(disc[1]), i + 1);
  });
  return out;
}

// طقم أرقام كامل من مستندات التشغيلة: النشرة السنوية للأسعار + بيان الفايدة.
export function setFromDocs(docs, { month } = {}) {
  const priceDoc = (docs || []).find((d) => /أسعار المستهلك/.test(d.name_ar || '') && /نشرة/.test(d.name_ar || ''))
    || (docs || []).find((d) => (d.figures || []).length);
  const rateDoc = (docs || []).find((d) => /البنك المركزي/.test(d.name_ar || ''));
  const figures = priceDoc ? extractPriceRows(priceDoc) : [];
  const rates = rateDoc ? extractRates(rateDoc) : [];
  const edition = priceDoc
    ? (String(priceDoc.name_ar).split('—').pop() || '').trim() || 'العدد الحالي'
    : '';
  for (const f of figures) f.month = edition.replace(/^عدد\s*/, 'عدد ');
  return {
    month: month || edition,
    edition,
    source: 'الجهاز المركزي للتعبئة العامة والإحصاء',
    bulletin: 'النشرة الشهرية لمتوسط أسعار المستهلك لأهم السلع الغذائية',
    auto: true,
    figures,
    rates,
    rateOffset: 0,
    pdfOffset: 4,
  };
}
