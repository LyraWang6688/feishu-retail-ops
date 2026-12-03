export const SALES_ORDER_CARD = Object.freeze({
  unpaid: '未收款',
  sizeSuffix: '码',
  delivered: '已交付',
  undelivered: '未交付',
  gift: '赠品',
  accessory: '配品',
  // ⭐ 2026-11-25（业务负责人：「增加一个录单人和售后人」）：订单卡第二行的两个人员标签。
  sender: '录单人',
  afterSales: '售后人',
  delivery: '交付',
  // ⭐ 2026-12-03：履约状态 → 卡片样式类（文案仍用后端原值，不另造词）。
  statusClasses: Object.freeze({
    delivered: { text: '已交付', className: 'ok' },
    undelivered: { text: '未交付', className: 'wait' },
    returned: { text: '已退货', className: 'back' },
    exchanged: { text: '已换货', className: 'exchange' },
    compensated: { text: '已赔货', className: 'compensate' },
  }),
});
