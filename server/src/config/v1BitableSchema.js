const { TABLES } = require('./v1BitableSchemaTables');

// 2026-12-09：tables 已整块搬到 v1BitableSchemaTables.js（800 行上限）——
//   这里只负责 appToken 与对外导出的形状；V1_BITABLE_SCHEMA.tables 的取值路径一个字没变。
// 目标多维表格不再有硬编码兜底：读不到就明确报错。此前默认值指向生产 Base，
// 任何漏配环境变量的场合都会静默写到生产，比如本地脚本和自动化测试。
// 这里用取值函数而不是模块级常量，是为了不在 import 阶段就抛错——只有真正
// 要访问多维表格的调用路径才需要这个变量。
const readAppToken = (env = process.env) => {
  const token = String(env.FEISHU_V1_BITABLE_APP_TOKEN || '').trim();
  if (!token) {
    throw new Error(
      '缺少环境变量 FEISHU_V1_BITABLE_APP_TOKEN：无法确定目标多维表格。' +
      '请在 .env 中显式配置该 Base，本配置不再回退到任何默认值。',
    );
  }
  return token;
};
const V1_BITABLE_SCHEMA = {
  get appToken() {
    return readAppToken();
  },
  tables: TABLES,
};
const getV1Table = (tableKey) => {
  const table = V1_BITABLE_SCHEMA.tables[tableKey];
  if (!table) throw new Error(`Unknown V1 table: ${tableKey}`);
  return table;
};
module.exports = {
  V1_BITABLE_SCHEMA,
  getV1Table,
  readAppToken,
};
