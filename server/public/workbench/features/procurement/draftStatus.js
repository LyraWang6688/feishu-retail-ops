const formatSavedAt = (savedAt, config) => {
  if (!savedAt) return '';
  const date = new Date(savedAt);
  if (Number.isNaN(date.getTime())) return '';
  const time = date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  return String(config.texts.draftSavedAt || '').replace('{time}', time);
};

export const renderDraftStatus = (host, status, detail = {}, config) => {
  const node = host?.querySelector?.('[data-pr-draft-status]');
  if (!node) return;
  let text = '';
  if (status === 'saving') text = config.texts.draftSaving;
  else if (status === 'saved') text = detail.savedAt ? formatSavedAt(detail.savedAt, config) : config.texts.draftSaved;
  else if (status === 'error') text = config.texts.draftSaveFailed;
  else if (status === 'pending') text = config.texts.draftUnsaved;
  node.dataset.draftStatus = status;
  node.textContent = text;
};