'use strict';

const ACCESSORY_PURCHASE_DOCUMENT = Object.freeze({
  title: '配品采购单',
  acceptanceTitle: '配品验收单',
  supplierLabel: '供应商',
  batchLabel: '报货批次号',
  totalLabel: '条数',
  amountLabel: '货单金额',
  columns: Object.freeze(['配品名称', '规格说明', '数量']),
  // 与鞋类共用 900px 单据宽度；三列合计 820。
  columnWidths: Object.freeze([360, 300, 160]),
  emptyText: '本批次没有明细',
  fileSuffix: '配品采购单',
  acceptanceFileSuffix: '配品验收单',
  notice: '{supplier} 配品采购单已生成，共 {lines} 条，图可以直接转给供应商。',
  acceptanceNotice: '{supplier} 配品验收单已生成，共 {lines} 条，图可以直接转给供应商。',
  imageKeyMissing: '配品采购单图片上传失败：无 image_key',
  imageSendFailed: '配品采购单图片发送失败',
});

module.exports = { ACCESSORY_PURCHASE_DOCUMENT };
