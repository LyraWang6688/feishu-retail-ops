/** 采购草稿控制器：按职责拆到 snapshot / restore / status / autoSave，本文件只做出口。 */
export { draftSnapshotOf, hasProducts } from './draftSnapshot.js';
export { restoreProcurementDraft } from './draftRestore.js';
export { renderDraftStatus } from './draftStatus.js';
export { createProcurementDraftAutoSave, startProcurementDraftAutoSave, createDraftMarker } from './draftAutoSave.js';
