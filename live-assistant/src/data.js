'use strict';

/**
 * 观众档案 + 历史评论（只读知识库）。
 *
 * 认人只认 secUid（用户标识）；没有 secUid 的评论绝不按昵称猜人。
 * 数据来源：live-assistant/data/audience.json、comments.json（由已回填的飞书两张 AI 表导出的种子）。
 */
const fs = require('node:fs');
const path = require('node:path');
const { toShanghaiIso } = require('./snapshot');

function parseTimeMs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const raw = String(value).trim();
  if (/^\d+$/.test(raw)) return Number(raw);
  const candidate = /[zZ]|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : raw.replace(' ', 'T') + '+08:00';
  const parsed = Date.parse(candidate);
  return Number.isFinite(parsed) ? parsed : null;
}

function asArray(value) {
  if (value === null || value === undefined || value === '') return [];
  if (Array.isArray(value)) return value.map((item) => String(item)).filter(Boolean);
  if (typeof value === 'string') {
    return value.split(/[；;，,\n]+/).map((item) => item.trim()).filter(Boolean);
  }
  return [String(value)];
}

function normalizeProfileRow(row) {
  if (!row || typeof row !== 'object') return null;
  const secUid = String(row['用户标识'] || row.secUid || '').trim();
  if (!secUid) return null;
  const structured = {
    常穿尺码: row['常穿尺码'] || row.structured?.常穿尺码 || row.structured?.size || null,
    偏好品类: row['偏好品类'] || row.structured?.偏好品类 || null,
    偏好材质款式: row['偏好材质/款式'] || row['偏好材质款式'] || row.structured?.偏好材质款式 || null,
    预算下限: row['预算下限'] ?? row.structured?.预算下限 ?? null,
    预算上限: row['预算上限'] ?? row.structured?.预算上限 ?? null,
    购买阶段: row['购买阶段'] || row.structured?.购买阶段 || null,
    主要关注点: row['主要关注点'] || row.structured?.主要关注点 || null,
  };
  return {
    secUid,
    nickname: String(row['昵称'] || row.nickname || '').trim(),
    firstSeen: row['首次出现'] || row.firstSeen || '',
    lastSeen: row['最近出现'] || row.lastSeen || '',
    sessionCount: Number(row['出现场次数'] ?? row.sessionCount ?? 0) || 0,
    commentCount: Number(row['评论总次数'] ?? row.commentCount ?? 0) || 0,
    lastSession: row['最近场次'] || row.lastSession || '',
    summary: row['历史需求摘要'] || row.summary || '',
    needTags: asArray(row['需求标签'] ?? row.needTags),
    evidenceIds: asArray(row['依据评论ID'] ?? row.evidenceIds),
    homepage: row['主页链接'] || row.homepage || '',
    credibility: row['身份可信度'] || row.credibility || 'secUid稳定',
    needUpdatedAt: row['需求更新时间'] || row.needUpdatedAt || '',
    structured,
  };
}

function normalizeCommentRow(row) {
  if (!row || typeof row !== 'object') return null;
  const content = String(row['评论内容'] ?? row.content ?? '').trim();
  if (!content) return null;
  const timeMs = parseTimeMs(row['评论时间'] ?? row.time ?? row.timeMs);
  const speakerRaw = row['发言者'] ?? row.speaker ?? '观众';
  const speaker = Array.isArray(speakerRaw) ? String(speakerRaw[0] || '观众') : String(speakerRaw || '观众');
  return {
    eventId: row['事件ID'] || row.eventId || row.msgId || '',
    secUid: String(row['用户标识'] ?? row.secUid ?? '').trim(),
    nickname: String(row['昵称'] ?? row.nickname ?? '').trim(),
    content,
    time: timeMs === null ? String(row['评论时间'] ?? row.time ?? '') : toShanghaiIso(timeMs),
    timeMs,
    speaker,
    categories: asArray(row['类别'] ?? row.categories),
    session: row['直播场次'] || row.session || '',
    credibility: row['身份可信度'] || row.credibility || '',
    source: row['数据来源'] || row.source || '',
  };
}

/**
 * 离线回放用：只按某场评论（已筛选的观众评论）聚合出观众档案。
 * 不依赖飞书；只用于「用前一天评论建档案、回放后一天评论」的验证。
 */
function buildProfilesFromComments(comments) {
  const bySecUid = new Map();
  const sorted = comments
    .filter((c) => c.speaker === '观众' && c.secUid)
    .slice()
    .sort((a, b) => (a.timeMs || 0) - (b.timeMs || 0));
  for (const comment of sorted) {
    let bucket = bySecUid.get(comment.secUid);
    if (!bucket) {
      bucket = { comments: [], sessions: new Set(), nickname: '', firstSeen: '', lastSeen: '' };
      bySecUid.set(comment.secUid, bucket);
    }
    bucket.comments.push(comment);
    if (comment.session) bucket.sessions.add(comment.session);
    if (comment.nickname) bucket.nickname = comment.nickname;
    if (!bucket.firstSeen) bucket.firstSeen = comment.time;
    bucket.lastSeen = comment.time;
  }
  const profiles = [];
  for (const [secUid, bucket] of bySecUid) {
    const latest = bucket.comments.slice(-5).reverse();
    const tags = [];
    for (const comment of bucket.comments) {
      for (const category of comment.categories) if (!tags.includes(category)) tags.push(category);
    }
    profiles.push(normalizeProfileRow({
      '用户标识': secUid,
      '昵称': bucket.nickname,
      '首次出现': bucket.firstSeen,
      '最近出现': bucket.lastSeen,
      '出现场次数': bucket.sessions.size,
      '评论总次数': bucket.comments.length,
      '最近场次': bucket.comments[bucket.comments.length - 1].session || '',
      '历史需求摘要': latest.map((c) => (c.time || '').slice(5, 10) + '：' + c.content).join('；'),
      '需求标签': tags,
      '依据评论ID': bucket.comments.map((c) => c.eventId).filter(Boolean),
      '主页链接': 'https://www.douyin.com/user/' + secUid,
      '身份可信度': 'secUid稳定',
      '需求更新时间': bucket.lastSeen,
    }));
  }
  return profiles;
}

function readJsonArray(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw new Error('读取数据文件失败 ' + file + ': ' + err.message);
  }
}

function createKnowledgeBase({ profiles = [], comments = [] } = {}) {
  const profileMap = new Map();
  for (const raw of profiles) {
    const profile = normalizeProfileRow(raw);
    if (profile) profileMap.set(profile.secUid, profile);
  }
  const normalizedComments = [];
  for (const raw of comments) {
    const comment = normalizeCommentRow(raw);
    if (comment) normalizedComments.push(comment);
  }
  const commentsBySecUid = new Map();
  for (const comment of normalizedComments) {
    if (!comment.secUid || comment.speaker !== '观众') continue;
    if (!commentsBySecUid.has(comment.secUid)) commentsBySecUid.set(comment.secUid, []);
    commentsBySecUid.get(comment.secUid).push(comment);
  }
  for (const list of commentsBySecUid.values()) {
    list.sort((a, b) => (a.timeMs || 0) - (b.timeMs || 0));
  }
  const stats = {
    audienceCount: profileMap.size,
    commentCount: normalizedComments.length,
    viewerCommentCount: normalizedComments.filter((c) => c.speaker === '观众').length,
    anchorCommentCount: normalizedComments.filter((c) => c.speaker === '主播').length,
    secUidViewerCommentCount: normalizedComments.filter((c) => c.speaker === '观众' && c.secUid).length,
    historyAudienceCount: commentsBySecUid.size,
  };
  return {
    stats,
    getAudience(secUid) {
      if (!secUid) return null;
      return profileMap.get(String(secUid)) || null;
    },
    /** 最近 limit 条观众历史评论（新→旧）。 */
    historyFor(secUid, limit = 5) {
      const list = commentsBySecUid.get(String(secUid || '')) || [];
      return list.slice(-Math.max(1, limit)).reverse().map((comment) => ({
        content: comment.content,
        time: comment.time,
        session: comment.session,
        categories: comment.categories,
      }));
    },
    allComments() {
      return normalizedComments;
    },
  };
}

function loadKnowledgeBase({ dataDir, audienceFile, commentsFile, profiles, comments } = {}) {
  const base = dataDir || path.resolve(__dirname, '..', 'data');
  const profileRows = profiles !== undefined ? profiles : readJsonArray(audienceFile || path.join(base, 'audience.json'));
  const commentRows = comments !== undefined ? comments : readJsonArray(commentsFile || path.join(base, 'comments.json'));
  return createKnowledgeBase({ profiles: profileRows, comments: commentRows });
}

module.exports = {
  parseTimeMs,
  normalizeProfileRow,
  normalizeCommentRow,
  buildProfilesFromComments,
  createKnowledgeBase,
  loadKnowledgeBase,
};
