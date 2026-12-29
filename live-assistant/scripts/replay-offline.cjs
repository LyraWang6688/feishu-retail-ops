'use strict';

/**
 * 离线回放验证（不连直播、不查飞书）。
 *
 * 做两件事：
 *   1. 用 12/26 的观众评论（有 secUid）临时建档案，再回放 12/27–12/28 的观众评论；
 *      统计「老客识别率」——认人只认 secUid，不看昵称。
 *   2. 对每条回放评论跑确定性规则，校验所有候选都来自商品可售快照，且价格/库存/类别/尺码条件不被违反；
 *      统计「有匹配款 / 明确说没有 / 需要主播确认」的分布。
 *
 * 用法：node scripts/replay-offline.cjs [--data dir] [--mirror dir]
 */
const fs = require('node:fs');
const path = require('node:path');
const { buildSellableSnapshot } = require('../src/snapshot');
const { normalizeCommentRow, buildProfilesFromComments, createKnowledgeBase } = require('../src/data');
const { buildHint } = require('../src/rules');

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--data') args.dataDir = argv[++i];
    else if (argv[i] === '--mirror') args.mirrorDir = argv[++i];
    else if (argv[i] === '--write-report') args.writeReport = argv[++i];
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv);
  const root = path.resolve(__dirname, '..');
  const dataDir = path.resolve(args.dataDir || path.join(root, 'data'));
  const mirrorDir = path.resolve(args.mirrorDir || path.join(root, 'data/mirror'));
  const mirror = JSON.parse(fs.readFileSync(path.join(mirrorDir, 'product.json'), 'utf8'));
  const snapshot = buildSellableSnapshot(mirror);
  const productById = new Map(snapshot.items.map((p) => [p.product_id, p]));

  const rawComments = JSON.parse(fs.readFileSync(path.join(dataDir, 'comments.json'), 'utf8'));
  const comments = rawComments.map(normalizeCommentRow).filter(Boolean);
  const seededProfiles = JSON.parse(fs.readFileSync(path.join(dataDir, 'audience.json'), 'utf8'));

  const dates = [...new Set(comments.map((c) => String(c.time || '').slice(0, 10)).filter(Boolean))].sort();
  const replayDates = dates.filter((d) => d >= '2026-12-27');
  const priorDate = '2026-12-26';
  const replayComments = comments.filter((c) => c.speaker === '观众' && c.secUid && replayDates.includes(String(c.time || '').slice(0, 10)));
  const priorComments = comments.filter((c) => c.speaker === '观众' && c.secUid && String(c.time || '').slice(0, 10) === priorDate);
  const priorProfiles = buildProfilesFromComments(priorComments);
  const kb = createKnowledgeBase({ profiles: priorProfiles, comments });

  const summary = {
    generatedAt: new Date().toISOString(),
    snapshot: {
      sellable: snapshot.items.length,
      updatedAt: snapshot.snapshotUpdatedAt,
      stats: snapshot.stats,
    },
    seed: { audienceProfiles: seededProfiles.length, comments: comments.length },
    replay: {
      builtProfilesFrom: priorDate,
      builtProfileCount: priorProfiles.length,
      replayDates,
      viewerCommentsWithSecUid: replayComments.length,
      knownAudienceBySecUid: 0,
      newAudienceNoProfile: 0,
      demand: { anySignal: 0, size: 0, gender: 0, styleTerm: 0, tagHint: 0, budget: 0, noSignal: 0 },
      outcomes: { withCandidates: 0, noCandidates: 0, noSignal: 0, missingStyleTerm: 0, filteredOut: 0 },
      invariantViolations: { unknownProduct: 0, priceMismatch: 0, stockMismatch: 0, sizeNotInStock: 0, genderMismatch: 0, overBudget: 0 },
      candidateCountTotal: 0,
      sampleReasons: {},
    },
  };

  const examples = [];
  for (const comment of replayComments) {
    const event = {
      eventId: comment.eventId, msgId: null, secUid: comment.secUid, nickname: comment.nickname,
      content: comment.content, time: comment.time, timeMs: comment.timeMs, src: 'offline-replay', speaker: '观众',
    };
    const audience = kb.getAudience(comment.secUid);
    const history = kb.historyFor(comment.secUid, 5);
    const hint = buildHint({
      event, audience, history, products: snapshot.items,
      snapshotUpdatedAt: snapshot.snapshotUpdatedAt, candidateLimit: 3,
    });
    if (audience) summary.replay.knownAudienceBySecUid += 1;
    else summary.replay.newAudienceNoProfile += 1;

    const need = hint.need;
    const hasSignal = Boolean(need.sizes.length || need.gender || need.styleTerms.length || need.tagHints.length || need.budgetMax !== null);
    if (hasSignal) summary.replay.demand.anySignal += 1; else summary.replay.demand.noSignal += 1;
    if (need.sizes.length) summary.replay.demand.size += 1;
    if (need.gender) summary.replay.demand.gender += 1;
    if (need.styleTerms.length) summary.replay.demand.styleTerm += 1;
    if (need.tagHints.length) summary.replay.demand.tagHint += 1;
    if (need.budgetMax !== null) summary.replay.demand.budget += 1;

    if (hint.candidates.length) {
      summary.replay.outcomes.withCandidates += 1;
      summary.replay.candidateCountTotal += hint.candidates.length;
    } else {
      summary.replay.outcomes.noCandidates += 1;
      if (!hasSignal) summary.replay.outcomes.noSignal += 1;
      else if (hint.missingStyleTerms.length) {
        summary.replay.outcomes.missingStyleTerm += 1;
        const key = '商品库暂无与「' + hint.missingStyleTerms.join('、') + '」直接对应的在售货品';
        summary.replay.sampleReasons[key] = (summary.replay.sampleReasons[key] || 0) + 1;
      } else summary.replay.outcomes.filteredOut += 1;
    }

    for (const cand of hint.candidates) {
      const origin = productById.get(cand.product_id);
      if (!origin) { summary.replay.invariantViolations.unknownProduct += 1; continue; }
      if (cand['单价'] !== origin['单价']) summary.replay.invariantViolations.priceMismatch += 1;
      if (cand['库存说明'] !== origin['库存说明']) summary.replay.invariantViolations.stockMismatch += 1;
      if (need.gender && cand['类别'] !== need.gender) summary.replay.invariantViolations.genderMismatch += 1;
      if (need.budgetMax !== null && cand['单价'] > need.budgetMax) summary.replay.invariantViolations.overBudget += 1;
      if (need.sizes.length) {
        const stock = new Map();
        for (const part of String(cand['库存说明']).split(/[｜|;；,，\s]+/)) {
          const m = part.match(/^(\d{2,3})[×xX*](\d+)$/);
          if (m) stock.set(String(Number(m[1])), Number(m[2]));
        }
        const ok = need.sizes.some((size) => (stock.get(size) || 0) > 0);
        if (!ok) summary.replay.invariantViolations.sizeNotInStock += 1;
      }
    }

    if (examples.length < 4 && (hasSignal || summary.replay.demand.noSignal > 0)) {
      const tagKey = hint.candidates.length ? 'with' : (hint.missingStyleTerms.length ? 'missing' : 'none');
      if (!examples.some((e) => e.kind === tagKey)) {
        examples.push({
          kind: tagKey,
          content: comment.content,
          need: { sizes: need.sizes, gender: need.gender, styleTerms: need.styleTerms, tagHints: need.tagHints, budgetMax: need.budgetMax },
          candidateCount: hint.candidates.length,
          top货号: hint.candidates[0] ? hint.candidates[0]['货号'] : null,
          noMatchReason: hint.noMatchReason,
        });
      }
    }
  }

  const reportPath = path.resolve(args.writeReport || path.join(root, 'docs', 'offline-replay-report.md'));
  const lines = [];
  lines.push('# 离线回放验证报告');
  lines.push('');
  lines.push('- 生成时间：' + summary.generatedAt);
  lines.push('- 商品可售快照：' + summary.snapshot.sellable + ' 条（当季未下架），快照更新 ' + summary.snapshot.updatedAt);
  lines.push('- 种子观众档案：' + summary.seed.audienceProfiles + ' 人；历史评论种子 ' + summary.seed.comments + ' 条');
  lines.push('');
  lines.push('## 回放设置');
  lines.push('- 用 ' + priorDate + ' 的观众评论（有 secUid）临时建档案：' + summary.replay.builtProfileCount + ' 人');
  lines.push('- 回放日期：' + replayDates.join('、'));
  lines.push('- 回放观众评论（有 secUid）：' + summary.replay.viewerCommentsWithSecUid + ' 条');
  lines.push('');
  lines.push('## 认人（只按 secUid，不看昵称）');
  lines.push('- 能被前一天档案认出的：' + summary.replay.knownAudienceBySecUid + ' 条');
  lines.push('- 前一天没出现过（新观众/无档案）：' + summary.replay.newAudienceNoProfile + ' 条');
  lines.push('');
  lines.push('## 需求解析覆盖');
  lines.push('- 识别出任一选货条件：' + summary.replay.demand.anySignal + ' 条；无具体条件：' + summary.replay.demand.noSignal + ' 条');
  lines.push('- 尺码 ' + summary.replay.demand.size + ' · 类别 ' + summary.replay.demand.gender + ' · 款式/品类词 ' + summary.replay.demand.styleTerm + ' · 卖点/场景 ' + summary.replay.demand.tagHint + ' · 预算 ' + summary.replay.demand.budget);
  lines.push('');
  lines.push('## 推荐结果');
  lines.push('- 有匹配候选：' + summary.replay.outcomes.withCandidates + ' 条（共 ' + summary.replay.candidateCountTotal + ' 个候选）');
  lines.push('- 明确说没有：' + summary.replay.outcomes.noCandidates + ' 条');
  lines.push('  - 其中无具体选货条件，需主播确认：' + summary.replay.outcomes.noSignal);
  lines.push('  - 商品库无对应款式/标签：' + summary.replay.outcomes.missingStyleTerm);
  lines.push('  - 有信号但条件筛完没有货：' + summary.replay.outcomes.filteredOut);
  lines.push('');
  lines.push('## 硬约束校验（价格/库存/类别/尺码/预算）');
  lines.push('- 候选不在快照中：' + summary.replay.invariantViolations.unknownProduct);
  lines.push('- 价格与快照不一致：' + summary.replay.invariantViolations.priceMismatch);
  lines.push('- 库存说明与快照不一致：' + summary.replay.invariantViolations.stockMismatch);
  lines.push('- 尺码不在库存说明中：' + summary.replay.invariantViolations.sizeNotInStock);
  lines.push('- 类别与需求不一致：' + summary.replay.invariantViolations.genderMismatch);
  lines.push('- 超出预算：' + summary.replay.invariantViolations.overBudget);
  lines.push('');
  lines.push('## 例子（脱敏，仅评论正文与解析结果）');
  for (const ex of examples) {
    lines.push('- 「' + ex.content + '」 → ' + JSON.stringify(ex.need) + ' → 候选 ' + ex.candidateCount + (ex.top货号 ? '（首选货号 ' + ex.top货号 + '）' : '') + (ex.noMatchReason ? '；' + ex.noMatchReason : ''));
  }
  lines.push('');
  lines.push('> 说明：价格、库存、货号都来自商品可售快照，规则不编造；没有匹配款时不硬推。');
  lines.push('');
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, lines.join('\n'));
  summary.reportPath = reportPath;
  process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
}

main();
