'use strict';

/**
 * 本地镜像的筛选公式解释器（只为 listByFilter 服务）。
 *
 * 只支持**我们代码自己生成**的公式形状：
 *   AND(...) / OR(...) / CurrentValue.[字段] 比较 / .contains("值")
 *   值："文本" / 数字 / TODAY() / TODAY()+N / TODAY()-N
 *
 * 任何不认识的形状 ⇒ 抛 MirrorFilterError ⇒ 调用方回退飞书（宁可慢一次，不算错）。
 */
// 用 cells 里的纯函数（**不要 require 网关**：gateway → mirrorRead → filter 会成环）。
const { textValue } = require('../v1Gateway/cells');

class MirrorFilterError extends Error {}

const DAY = 86400000;
const SHANGHAI_OFFSET_MS = 8 * 3600 * 1000;
const dayKeyOf = (ms) => Math.floor((Number(ms) + SHANGHAI_OFFSET_MS) / DAY);
const dayKeyOfDate = (text) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || '').trim());
  if (!m) return null;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY);
};

const tokenize = (expression) => {
  const out = [];
  const text = String(expression || '');
  let i = 0;
  const readUntil = (ch) => {
    i += 1; // 跳过开头的 [ 或 "
    let value = '';
    while (i < text.length && text[i] !== ch) { value += text[i]; i += 1; }
    if (text[i] !== ch) throw new MirrorFilterError('unterminated');
    i += 1;
    return value;
  };
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) { i += 1; continue; }
    if (ch === '(' || ch === ')' || ch === ',' || ch === '.') { out.push(ch); i += 1; continue; }
    if (ch === '[') { out.push({ field: readUntil(']') }); continue; }
    if (ch === '"') { out.push({ text: readUntil('"') }); continue; }
    const rest = text.slice(i);
    const today = /^TODAY\(\)(?:([+-])\s*(\d+))?/.exec(rest);
    if (today) {
      const sign = today[1] === '-' ? -1 : 1;
      out.push({ today: sign * (Number(today[2]) || 0) });
      i += today[0].length;
      continue;
    }
    const number = /^-?\d+(?:\.\d+)?/.exec(rest);
    if (number) { out.push({ number: Number(number[0]) }); i += number[0].length; continue; }
    const word = /^[A-Za-z_]+/.exec(rest);
    if (word) { out.push({ word: word[0] }); i += word[0].length; continue; }
    const op = /^(>=|<=|=|!=|>|<)/.exec(rest);
    if (op) { out.push({ op: op[0] }); i += op[0].length; continue; }
    throw new MirrorFilterError(`unexpected ${ch}`);
  }
  return out;
};

const parse = (tokens) => {
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  const expect = (value) => {
    const token = next();
    if (!token || (typeof token === 'string' ? token !== value : token.word !== value)) {
      throw new MirrorFilterError(`expect ${value}`);
    }
  };
  const parseValue = () => {
    const token = next();
    if (!token || typeof token === 'string') throw new MirrorFilterError('value');
    if ('text' in token) return { kind: 'text', value: token.text };
    if ('number' in token) return { kind: 'number', value: token.number };
    if ('today' in token) return { kind: 'today', offset: token.today };
    throw new MirrorFilterError('value');
  };
  const parseCondition = () => {
    const token = next();
    if (token && token.field) {
      // [字段].contains("…") / [字段] 比较
      if (peek() === '.') next();
      const after = peek();
      if (after && after.word === 'contains') {
        next(); expect('('); const value = parseValue(); expect(')');
        return { op: 'contains', field: token.field, value };
      }
      const opToken = next();
      if (!opToken || !opToken.op) throw new MirrorFilterError('op');
      const value = parseValue();
      return { op: opToken.op, field: token.field, value };
    }
    if (token && token.word === 'CurrentValue') {
      expect('.');
      const bracket = next();
      if (!bracket || !bracket.field) throw new MirrorFilterError('field');
      if (peek() === '.') next();
      const after = peek();
      if (after && after.word === 'contains') {
        next(); expect('('); const value = parseValue(); expect(')');
        return { op: 'contains', field: bracket.field, value };
      }
      const opToken = next();
      if (!opToken || !opToken.op) throw new MirrorFilterError('op');
      const value = parseValue();
      return { op: opToken.op, field: bracket.field, value };
    }
    throw new MirrorFilterError('condition');
  };
  const parseExpr = () => {
    const token = peek();
    if (token && token.word === 'AND') {
      next(); expect('(');
      const items = [parseExpr()];
      while (peek() === ',') { next(); items.push(parseExpr()); }
      expect(')');
      return { type: 'and', items };
    }
    if (token && token.word === 'OR') {
      next(); expect('(');
      const items = [parseExpr()];
      while (peek() === ',') { next(); items.push(parseExpr()); }
      expect(')');
      return { type: 'or', items };
    }
    return { type: 'condition', ...parseCondition() };
  };
  const ast = parseExpr();
  if (pos !== tokens.length) throw new MirrorFilterError('trailing');
  return ast;
};

const compare = (left, op, right) => {
  if (op === 'contains') return String(textValue(left)).includes(String(right.value));
  if (right.kind === 'today' || (right.kind === 'text' && /^\d{4}-\d{2}-\d{2}$/.test(right.value))) {
    const leftDay = typeof left === 'number' ? dayKeyOf(left) : dayKeyOfDate(textValue(left));
    const rightDay = right.kind === 'today' ? dayKeyOf(Date.now()) + right.offset : dayKeyOfDate(right.value);
    if (leftDay === null || rightDay === null) return false;
    return compareNumbers(leftDay, op, rightDay);
  }
  if (typeof left === 'number' || right.kind === 'number') {
    return compareNumbers(Number(left), op, Number(right.value));
  }
  const l = String(textValue(left));
  const r = String(right.value);
  if (op === '=') return l === r;
  if (op === '!=') return l !== r;
  return compareNumbers(l, op, r);
};

const compareNumbers = (a, op, b) => {
  switch (op) {
    case '=': return a === b;
    case '!=': return a !== b;
    case '>': return a > b;
    case '>=': return a >= b;
    case '<': return a < b;
    case '<=': return a <= b;
    default: throw new MirrorFilterError(`unsupported op ${op}`);
  }
};

const evaluate = (ast, fields) => {
  if (ast.type === 'and') return ast.items.every((item) => evaluate(item, fields));
  if (ast.type === 'or') return ast.items.some((item) => evaluate(item, fields));
  const left = fields?.[ast.field];
  return compare(left, ast.op, ast.value);
};

const compileFilter = (expression) => {
  const text = String(expression || '').trim();
  if (!text) throw new MirrorFilterError('empty');
  const ast = parse(tokenize(text));
  return (fields) => evaluate(ast, fields || {});
};

const isMirrorFilterError = (error) => error instanceof MirrorFilterError;

module.exports = { compileFilter, isMirrorFilterError, MirrorFilterError };