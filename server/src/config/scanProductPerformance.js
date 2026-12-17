'use strict';

/**
 * 裸扫码页「货品表现」唯一配置（2026-12-17 业务负责人确认）。
 *   · 单品 /r 与货品组 /g 共用同一个渲染块；差别只是 subject 的解析/聚合。
 *   · 购物车外的 6 个指标全部来自「货品信息」公式，不在代码里重算单品口径。
 *   · 货品组：4 个可加指标按成员求和；盈亏判断与盈亏平衡数用汇总值按同规则派生。
 */
const SCAN_PRODUCT_PERFORMANCE = Object.freeze({
  permission: 'scan.productPerformance.read',
  title: '货品表现',
  subtitle: '全历史累计 · 按货品记录 ID 统计',
  adminBadge: '仅管理员可见',
  sizeTitle: '按尺码销售',
  sizeHint: '净销量 = 销售减少 − 销售增加',
  totalLabel: '合计',
  missingText: '—',
  emptySizeText: '暂无销售流水',
  pairUnit: '双',
  sizeHeader: Object.freeze({ size: '尺码', quantity: '销售数量' }),
  metrics: Object.freeze([
    Object.freeze({ key: 'purchaseQuantity', label: '采购数量', field: '采购数量', groupAggregate: 'sum', format: 'pairs' }),
    Object.freeze({ key: 'salesQuantity', label: '销售数量', field: '销售数量', groupAggregate: 'sum', format: 'pairs' }),
    Object.freeze({ key: 'cumulativeCost', label: '累计成本', field: '累计成本', groupAggregate: 'sum', format: 'money' }),
    Object.freeze({ key: 'cumulativeSales', label: '累计销售', field: '累计销售', groupAggregate: 'sum', format: 'money' }),
    Object.freeze({ key: 'profitJudgement', label: '盈亏判断', field: '盈亏判断', groupAggregate: 'profit', format: 'profit' }),
    Object.freeze({ key: 'breakEvenQuantity', label: '盈亏平衡数', field: '盈亏平衡数', groupAggregate: 'breakEven', format: 'number' }),
  ]),
  priceField: '单价',
  ledger: Object.freeze({
    recordIdField: 'record ID',
    sizeField: '尺码',
    behaviorField: '库存行为',
    quantityField: '变动数量',
    saleOut: '销售减少',
    saleReturn: '销售增加',
    missingSize: '未标尺码',
  }),
  profit: Object.freeze({ loss: '亏损', gain: '盈利', even: '持平' }),
});

module.exports = { SCAN_PRODUCT_PERFORMANCE };