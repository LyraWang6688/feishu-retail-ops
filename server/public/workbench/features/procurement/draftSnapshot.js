/** 采购草稿快照：只取会进服务端的字段；savedAt / dirty 是本地状态。 */
export const draftSnapshotOf = (draft = {}) => {
  const { savedAt, dirty, ...snapshot } = draft || {};
  return snapshot;
};

export const hasProducts = (draft) => Boolean(draft && Object.keys(draft.products || {}).length);
