'use strict';

/**
 * 确定性需求解析 + 选货规则（先跑通；模型只做后面的需求提炼/话术润色）。
 *
 * 原则：
 *   - 只按 secUid 认老客，绝不按昵称猜人；
 *   - 价格、库存、货号全部来自商品可售快照，不编造；
 *   - 没有匹配款就明确说没有（不硬凑），商品库没有的款式/标签直接说没有；
 *   - 只生成给主播/中控看的私密提示，不发送任何消息到抖音公屏。
 */
const { parseStockMap } = require('./snapshot');

const STYLE_TERMS = Object.freeze([
  '休闲棉鞋', '雪地靴', '马丁靴', '羊毛靴', '长筒靴', '短靴', '长靴', '跑步鞋', '运动鞋',
  '帆布鞋', '休闲鞋', '棉鞋', '单鞋', '布鞋', '皮鞋', '板鞋', '靴子', '高跟鞋', '凉鞋',
  '拖鞋', '乐福鞋', '老爹鞋', '豆豆鞋',
]);

const GENDER_MALE = /(男鞋|男款|男士|男生|男人|男式|男宝|老公|丈夫|男朋友|爸爸|老爸|父亲|给爸|送爸|儿子|男)/;
const GENDER_FEMALE = /(女鞋|女款|女士|女生|女人|女式|女宝|老婆|媳妇|女朋友|妈妈|老妈|母亲|给妈|送妈|婆婆|闺女|女儿|女)/;

const KEYWORD_RULES = Object.freeze([
  { label: '婚礼/婚宴', re: /(婚礼|结婚|婚宴|新娘|伴娘|订婚)/, tags: ['婚礼宴会', '参加婚宴'] },
  { label: '上班/通勤', re: /(上班|通勤|工作穿|职业)/, tags: ['上班通勤', '通勤族'] },
  { label: '约会/聚会', re: /(聚会|约会|相亲|聚餐)/, tags: ['约会聚会'] },
  { label: '送礼', re: /(送人|送礼|礼物|送给|送长辈|孝敬)/, tags: ['送礼人群', '送长辈'] },
  { label: '保暖', re: /(保暖|加绒|加厚|暖和|过冬|冬天)/, tags: ['保暖御寒'] },
  { label: '羊毛', re: /(羊毛)/, tags: ['羊毛保暖', '羊毛羊皮', '羊皮'] },
  { label: '软底', re: /(软底|软帮|软)/, tags: ['软底舒适', '软底软帮'] },
  { label: '防滑', re: /(防滑)/, tags: ['防滑耐磨'] },
  { label: '透气', re: /(透气|不闷)/, tags: ['透气不闷脚', '真皮透气'] },
  { label: '轻便不累', re: /(轻便|轻巧|不累|久站)/, tags: ['轻便耐穿', '鞋底轻巧', '久穿久站不累'] },
  { label: '真皮/牛皮', re: /(牛皮|真皮|全皮|头层皮)/, tags: ['头层牛皮', '真皮透气'] },
  { label: '便宜实惠', re: /(便宜|实惠|性价比|特价|清仓|划算|打折|优惠)/, tags: ['性价比高', '特价清仓'] },
  { label: '大码/脚宽', re: /(大码|脚大|脚宽|肥脚|脚胖)/, tags: ['大码友好'] },
  { label: '显瘦显高', re: /(显瘦|增高|显高)/, tags: ['增高显瘦', '显脚小'] },
  { label: '不磨脚', re: /(不磨脚|磨脚)/, tags: ['不磨脚'] },
  { label: '防水', re: /(防水|防雨|下雨)/, tags: ['防雨防水'] },
  { label: '一脚蹬', re: /(一脚蹬|懒人)/, tags: ['一脚蹬方便'] },
  { label: '学生', re: /(学生|上学|校园)/, tags: ['学生党', '校园穿搭'] },
  { label: '运动跑步', re: /(运动|跑步|健身)/, tags: ['运动跑步'] },
  { label: '旅游出行', re: /(旅游|旅行|出门玩)/, tags: ['旅游出行'] },
  { label: '商务', re: /(商务|正装|面试)/, tags: ['商务场合', '版型正'] },
  { label: '给妈妈', re: /(妈妈|老妈|母亲|婆婆)/, tags: ['45+岁舒适妈妈', '36-45岁精致妈妈', '送长辈'] },
  { label: '给爸爸', re: /(爸爸|老爸|父亲|公公)/, tags: ['45+岁爸爸辈'] },
]);

function normalizeText(value) {
  return String(value || '')
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[Ａ-Ｚａ-ｚ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .trim();
}

const SIZE_SEPARATORS = '、,，/和或~～-';

/** 从 start 位置线性扫描「34、35码」「38码」这类尺码列表（不用可能回溯的正则）。 */
function parseSizeListAt(text, start) {
  let i = start;
  const sizes = [];
  while (i < text.length) {
    while (text[i] === ' ') i += 1;
    const token = text.slice(i, i + 2);
    if (!/^(3[4-9]|4[0-8])$/.test(token)) break;
    if (/\d/.test(text[i + 2] || '')) break;
    sizes.push(String(Number(token)));
    i += 2;
    while (text[i] === ' ') i += 1;
    if (text[i] === '码' || text[i] === '号') return { sizes, end: i + 1 };
    if (i >= text.length) break;
    // 列表分隔符；或者空白后直接跟下一个尺码（如「38 39码」）
    if (!SIZE_SEPARATORS.includes(text[i]) && !/^(3[4-9]|4[0-8])/.test(text.slice(i, i + 2))) break;
    if (SIZE_SEPARATORS.includes(text[i])) i += 1;
  }
  return null;
}

function extractSizes(text) {
  const normalized = normalizeText(text);
  const found = new Set();
  const numberPattern = /(3[4-9]|4[0-8])(?!\d)/g;
  let match;
  while ((match = numberPattern.exec(normalized)) !== null) {
    if (match.index > 0 && /\d/.test(normalized[match.index - 1])) continue;
    const parsed = parseSizeListAt(normalized, match.index);
    if (parsed) {
      for (const size of parsed.sizes) found.add(size);
      numberPattern.lastIndex = parsed.end;
    }
  }
  for (const m of normalized.matchAll(/穿\s*(3[4-9]|4[0-8])(?!\d)/g)) found.add(String(Number(m[1])));
  for (const m of normalized.matchAll(/(3[4-9]|4[0-8])\s*的(?!岁)/g)) found.add(String(Number(m[1])));
  return [...found].map(Number).sort((a, b) => a - b).map(String);
}

function extractGender(text) {
  const normalized = normalizeText(text);
  const male = GENDER_MALE.test(normalized);
  const female = GENDER_FEMALE.test(normalized);
  if (male && !female) return '男';
  if (female && !male) return '女';
  return null;
}

function extractBudget(text) {
  const normalized = normalizeText(text);
  let max = null;
  const consider = (value) => {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0 && (max === null || n > max)) max = n;
  };
  for (const m of normalized.matchAll(/(\d{2,5})\s*(?:块|元|块钱|左右|以内|以下|之内)/g)) consider(m[1]);
  for (const m of normalized.matchAll(/预算\s*(\d{2,5})/g)) consider(m[1]);
  for (const m of normalized.matchAll(/(\d{2,5})\s*多/g)) consider(Number(m[1]) + 99);
  return max;
}

function extractStyleTerms(text, products = []) {
  const normalized = normalizeText(text);
  const vocabulary = new Set(STYLE_TERMS);
  for (const product of products) {
    if (product.品类) vocabulary.add(String(product.品类));
  }
  const sorted = [...vocabulary].sort((a, b) => b.length - a.length);
  const matched = [];
  for (const term of sorted) {
    if (term.length >= 2 && normalized.includes(term) && !matched.some((existing) => existing.includes(term))) {
      matched.push(term);
    }
  }
  return matched;
}

function extractTagHints(text, products = []) {
  const normalized = normalizeText(text);
  const labels = [];
  const ruleTags = new Set();
  for (const rule of KEYWORD_RULES) {
    if (rule.re.test(normalized)) {
      if (!labels.includes(rule.label)) labels.push(rule.label);
      for (const tag of rule.tags) ruleTags.add(tag);
    }
  }
  const vocabulary = new Set();
  for (const product of products) {
    for (const tag of [...(product.主推人群 || []), ...(product.主推场景 || []), ...(product.核心卖点 || [])]) {
      if (tag) vocabulary.add(tag);
    }
  }
  for (const tag of vocabulary) {
    if (normalized.includes(tag)) {
      ruleTags.add(tag);
      if (!labels.includes(tag)) labels.push(tag);
    }
  }
  return { labels, tags: [...ruleTags] };
}

function buildNeed(text, products = []) {
  const normalized = normalizeText(text);
  const tagInfo = extractTagHints(normalized, products);
  return {
    rawText: normalized,
    sizes: extractSizes(normalized),
    gender: extractGender(normalized),
    styleTerms: extractStyleTerms(normalized, products),
    tagHints: tagInfo.labels,
    ruleTags: tagInfo.tags,
    budgetMax: extractBudget(normalized),
    stage: /(想买|要一|下单|怎么买|拍|链接|留一|给我留|订)/.test(normalized)
      ? '购买意向'
      : /(看看|有没有|有吗|多少钱|怎么卖|介绍|什么样)/.test(normalized) ? '咨询' : '互动',
  };
}

function productTags(product) {
  return [...(product.主推人群 || []), ...(product.主推场景 || []), ...(product.核心卖点 || [])];
}

function productMatchesTerm(product, term) {
  if (product.品类 && String(product.品类).includes(term)) return true;
  return productTags(product).some((tag) => String(tag).includes(term));
}

function hasSelectionSignal(need) {
  return Boolean(
    need.sizes.length || need.gender || need.styleTerms.length || need.tagHints.length || need.budgetMax !== null
  );
}

function recommend(products, need, options = {}) {
  const limit = Math.max(1, Number(options.limit) || 3);
  const missingStyleTerms = [];
  if (!need.rawText) {
    return { candidates: [], noMatchReason: '评论为空，无法判断需求。', missingStyleTerms: [] };
  }
  if (!hasSelectionSignal(need)) {
    return {
      candidates: [],
      noMatchReason: '未识别到具体选货条件（尺码/类别/款式品类/预算/卖点），请主播确认顾客问的是哪一款。',
      missingStyleTerms: [],
    };
  }
  const priced = products.filter((p) => typeof p.单价 === 'number' && Number.isFinite(p.单价));
  const inStock = priced.filter((p) => p.库存说明 && p.库存说明 !== '无库存');

  let pool = inStock;
  if (need.styleTerms.length) {
    const matchedIds = new Set();
    for (const term of need.styleTerms) {
      const hits = priced.filter((p) => productMatchesTerm(p, term));
      if (!hits.length) {
        missingStyleTerms.push(term);
      } else {
        for (const hit of hits) matchedIds.add(hit.product_id);
      }
    }
    if (missingStyleTerms.length) {
      return {
        candidates: [],
        noMatchReason: '商品库暂无与「' + missingStyleTerms.join('、') + '」直接对应的在售货品（现有字段只有品类/主推人群/主推场景/核心卖点/库存/价格），请主播确认款式。',
        missingStyleTerms,
      };
    }
    pool = inStock.filter((p) => matchedIds.has(p.product_id));
  }

  const filterNotes = [];
  if (need.gender) {
    pool = pool.filter((p) => p.类别 === need.gender);
    filterNotes.push('类别=' + need.gender);
  }
  if (need.budgetMax !== null) {
    pool = pool.filter((p) => p.单价 <= need.budgetMax);
    filterNotes.push('单价≤¥' + need.budgetMax);
  }
  if (need.sizes.length) {
    pool = pool.filter((p) => {
      const stock = parseStockMap(p.库存说明);
      return need.sizes.some((size) => (stock.get(size) || 0) > 0);
    });
    filterNotes.push('尺码' + need.sizes.join('/') + '有库存');
  }

  const tagFilterActive = need.ruleTags.length > 0 || need.tagHints.length > 0;
  const scored = [];
  for (const product of pool) {
    const tags = productTags(product);
    const tagHits = tags.filter((tag) => need.ruleTags.includes(tag) || need.rawText.includes(tag));
    if (tagFilterActive && tagHits.length === 0) continue;
    const styleHits = need.styleTerms.filter((term) => productMatchesTerm(product, term));
    const matchedSizes = need.sizes.length
      ? need.sizes.filter((size) => (parseStockMap(product.库存说明).get(size) || 0) > 0)
      : [];
    const score = tagHits.length * 2 + styleHits.length * 3 + (matchedSizes.length ? 1 : 0);
    scored.push({ product, tagHits, styleHits, matchedSizes, score });
  }
  scored.sort((a, b) => b.score - a.score || a.product.单价 - b.product.单价 || String(a.product.货号).localeCompare(String(b.product.货号)));

  if (!scored.length) {
    const notes = filterNotes.length ? filterNotes.join('；') : (need.tagHints.length ? '卖点/场景 ' + need.tagHints.join('、') : '当前条件');
    return {
      candidates: [],
      noMatchReason: '当季在售且未下架的商品中，没有符合条件（' + notes + '）的货品，请主播确认。',
      missingStyleTerms,
    };
  }

  const candidates = scored.slice(0, limit).map(({ product, tagHits, styleHits, matchedSizes }) => {
    const matchedReasons = [];
    if (matchedSizes.length) matchedReasons.push('尺码' + matchedSizes.join('/') + '有货（库存 ' + product.库存说明 + '）');
    if (need.gender) matchedReasons.push('类别匹配：' + need.gender);
    if (styleHits.length) matchedReasons.push('款式/品类命中：' + styleHits.join('、'));
    if (tagHits.length) matchedReasons.push('卖点/场景命中：' + tagHits.join('、'));
    if (need.budgetMax !== null) matchedReasons.push('单价¥' + product.单价 + ' ≤ 预算¥' + need.budgetMax);
    return Object.assign({}, product, { matchedReasons });
  });
  return { candidates, noMatchReason: null, missingStyleTerms };
}

function buildHint({ event, audience = null, history = [], products = [], snapshotUpdatedAt = '', candidateLimit = 3 } = {}) {
  const need = buildNeed(event.content, products);
  const rec = recommend(products, need, { limit: candidateLimit });
  const name = event.nickname ? '@' + event.nickname : '@这位朋友';
  let suggestedReply;
  if (rec.candidates.length) {
    const top = rec.candidates[0];
    const descriptor = [top.品类, top.类别, top.颜色].filter(Boolean).join('/');
    const reasons = top.matchedReasons.length ? '（' + top.matchedReasons.join('；') + '）' : '';
    suggestedReply = name + '，可看下 货号' + (top.货号 || '（缺货号）') + (descriptor ? '（' + descriptor + '）' : '') +
      '：单价¥' + top.单价 + '，库存 ' + top.库存说明 + '。' + reasons + ' 价格和库存以当前快照为准。' +
      (rec.candidates.length > 1 ? ' 另有' + (rec.candidates.length - 1) + ' 款备选，见提示卡。' : '');
  } else {
    suggestedReply = name + '，这个需求当前在售商品里暂时没匹配到合适的款，我先帮你确认一下，避免报错价/库存。';
  }
  const identity = {
    label: event.secUid ? 'secUid稳定' : '仅昵称',
    reliable: Boolean(event.secUid),
  };
  const reminders = ['私密提示：仅主播/中控可见，不会自动发送到公屏。'];
  if (!event.secUid) reminders.push('这条评论没有 secUid，不能确认是老客，请勿按历史顾客对待。');
  if (!audience) reminders.push('没有该观众的历史档案（新观众或身份不可靠），只按本次评论回答。');
  if (!rec.candidates.length) reminders.push('没有匹配款时不要编造价格/库存/尺码，请主播确认。');
  return {
    id: event.eventId,
    seq: event.seq || null,
    event: {
      eventId: event.eventId,
      msgId: event.msgId || null,
      secUid: event.secUid || null,
      nickname: event.nickname || '观众',
      content: event.content,
      time: event.time,
      roomId: event.roomId || null,
      src: event.src || null,
    },
    speaker: event.speaker || '观众',
    identity,
    audience: audience || null,
    history: history || [],
    need: {
      sizes: need.sizes,
      gender: need.gender,
      styleTerms: need.styleTerms,
      tagHints: need.tagHints,
      budgetMax: need.budgetMax,
      stage: need.stage,
      rawText: need.rawText,
    },
    candidates: rec.candidates,
    noMatchReason: rec.noMatchReason,
    missingStyleTerms: rec.missingStyleTerms,
    suggestedReply,
    reminders,
    snapshotUpdatedAt,
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  STYLE_TERMS,
  KEYWORD_RULES,
  extractSizes,
  extractGender,
  extractBudget,
  extractStyleTerms,
  extractTagHints,
  buildNeed,
  productMatchesTerm,
  recommend,
  buildHint,
};
