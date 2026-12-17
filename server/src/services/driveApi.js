'use strict';

/**
 * 飞书云盘（Drive）访问层 —— 2026-11-10 为「货品样例图 → 云盘」新增（业务负责人）。
 *
 * 为什么单独一层（不塞进 `v1BitableGateway`）：
 *   · 网关负责的是"**业务表**（多维表格记录）的读写"；云盘文件的下载/上传是**另一类资源**；
 *   · 单文件 ≤800 行的棘轮（`scripts/check-file-size.mjs`）—— 网关本来已接近上限。
 *   ⇒ 网关在构造器里挂一个 `this.drive = createDriveApi(this.client)`，业务 service 调 `gateway.drive.*`。
 *
 * 只封装官方 SDK 的四个接口，**不做任何业务判断**（文件夹 token / 命名 / 覆盖策略都在调用方 config）：
 *   · 下载素材：`drive.media.download`（GET `drive/v1/medias/{file_token}/download`）
 *   · 上传文件：`drive.file.uploadAll`（POST `drive/v1/files/upload_all`，`parent_type=explorer`）
 *   · 列目录：  `drive.file.list`（GET `drive/v1/files?folder_token=…`）
 *   · 删文件：  `drive.file.delete`（DELETE `drive/v1/files/{file_token}?type=file`）
 *
 * ⚠️ 官方限制（上传类接口）：**5 QPS / 10000 次每天，且不支持并发调用**（并发会回 1061045）
 *    ⇒ 调用方必须**串行**使用本层。
 */

/**
 * @param {object} client `@larksuiteoapi/node-sdk` 的 Client 实例（与网关共用同一个）
 */
const extraOfAttachment = (attachment) => {
  const raw = String(attachment?.tmp_url || attachment?.url || '').trim();
  if (!raw) return '';
  try {
    return new URL(raw).searchParams.get('extra') || '';
  } catch (error) {
    return '';
  }
};

const createDriveApi = (client) => {
  if (!client) throw new Error('createDriveApi 需要 lark client');

  /** 结构化应答的失败判定：`code !== 0` ⇒ 明确被拒（可判定"没写"；结果未知的异常不在此列）。 */
  const assertOk = (response, operation) => {
    if (response && typeof response.code === 'number' && response.code !== 0) {
      const error = new Error(`${operation} 失败: ${response.msg || 'unknown'} (Code: ${response.code})`);
      error.driveRejected = true;
      error.driveCode = response.code;
      error.larkData = { code: response.code, msg: response.msg, log_id: response.log_id };
      throw error;
    }
  };

  /**
   * 下载一个素材（多维表格附件里的 `file_token`）为 Buffer。
   *
   * ⭐ 2026-11-17（业务负责人昨天开了高级权限）：开了**高级权限**的多维表格，下载素材必须
   *   带 `extra` 查询参数（`{"bitablePerm":{"tableId":"…","rev":…}}`），否则飞书回 400。
   *   `extra` 不用自己拼：附件对象里的 `tmp_url` 已经带了，`extraOfAttachment()` 取出来即可。
   *   不传 `extra` 时请求形状与改前逐字一致（兼容没有高级权限 / 非 Bitable 素材）。
   */
  const downloadMedia = async (fileToken, operation = 'download media', { extra = '' } = {}) => {
    const token = String(fileToken ?? '').trim();
    if (!token) throw new Error(`${operation} 缺少 file_token`);
    const extraParam = String(extra || '').trim();
    const response = await client.drive.media.download({
      path: { file_token: token },
      ...(extraParam ? { params: { extra: extraParam } } : {}),
    });
    if (!response || typeof response.getReadableStream !== 'function') {
      throw new Error(`${operation} 失败：未拿到文件流`);
    }
    const chunks = [];
    for await (const chunk of response.getReadableStream()) chunks.push(Buffer.from(chunk));
    if (!chunks.length) throw new Error(`${operation} 失败：素材内容为空`);
    return Buffer.concat(chunks);
  };

  /** 上传一个文件到云盘文件夹，返回云盘文件的 `file_token`。 */
  const uploadDriveFile = async ({ folderToken, fileName, content, operation = 'upload drive file' } = {}) => {
    const parent = String(folderToken ?? '').trim();
    const name = String(fileName ?? '').trim();
    if (!parent) throw new Error(`${operation} 缺少 folder_token`);
    if (!name) throw new Error(`${operation} 缺少文件名`);
    if (!Buffer.isBuffer(content) || !content.length) throw new Error(`${operation} 缺少文件内容`);
    const response = await client.drive.file.uploadAll({
      data: {
        file_name: name,
        parent_type: 'explorer',
        parent_node: parent,
        size: content.length,
        file: content,
      },
    });
    assertOk(response, operation);
    const token = response?.file_token || response?.data?.file_token || response?.data?.data?.file_token;
    if (!token) throw new Error(`${operation} 成功但未返回 file_token`);
    return token;
  };

  /**
   * 列出一个云盘文件夹里的文件（**只当前层级**；返回 `{ token, name, type }[]`）。
   *
   * ⭐ 2026-11-11 真机发现：飞书 `drive.file.list` 单页最多 200 条，**不是全量**。
   *   2026-11-10 首轮补跑后云盘已有 274 个文件 ⇒ 只取第一页会让「同名覆盖」找不到第 200 名之后的
   *   同名文件（重传/换图时误判"不存在"⇒ 可能传出同名重复）。
   *   ⇒ 按 `next_page_token` 翻页拉全（上限 50 页 = 10000 个文件）。
   */
  const listDriveFolder = async (folderToken, operation = 'list drive folder') => {
    const parent = String(folderToken ?? '').trim();
    if (!parent) throw new Error(`${operation} 缺少 folder_token`);
    const files = [];
    let pageToken = '';
    for (let page = 0; page < 50; page += 1) {
      const params = { folder_token: parent, page_size: 200 };
      if (pageToken) params.page_token = pageToken;
      const response = await client.drive.file.list({ params });
      assertOk(response, operation);
      for (const file of response?.data?.files || []) {
        files.push({ token: file?.token, name: file?.name, type: file?.type });
      }
      pageToken = response?.data?.next_page_token || '';
      if (!response?.data?.has_more || !pageToken) break;
    }
    return files;
  };

  /** 把一个云盘文件移动到另一个文件夹（官方 drive.file.move，异步任务）。 */
  const moveDriveFile = async (fileToken, folderToken, operation = 'move drive file') => {
    const token = String(fileToken ?? '').trim();
    const parent = String(folderToken ?? '').trim();
    if (!token) throw new Error(`${operation} 缺少 file_token`);
    if (!parent) throw new Error(`${operation} 缺少 folder_token`);
    const response = await client.drive.file.move({
      path: { file_token: token },
      data: { type: 'file', folder_token: parent },
    });
    assertOk(response, operation);
    return { token, taskId: response?.data?.task_id || response?.data?.data?.task_id || '' };
  };

  /** 删除一个云盘文件（同名覆盖时先删旧文件；进回收站，不是硬删）。 */
  const deleteDriveFile = async (fileToken, operation = 'delete drive file') => {
    const token = String(fileToken ?? '').trim();
    if (!token) throw new Error(`${operation} 缺少 file_token`);
    const response = await client.drive.file.delete({ params: { type: 'file' }, path: { file_token: token } });
    assertOk(response, operation);
    return { token };
  };

  /**
   * 把一个云盘文件的**所有者**转移给固定的人（业务负责人 2026-11-10：统一归赵瑞玲）。
   * @param {string} fileToken 云盘 file_token
   * @param {{ owner?: { openId?: string, email?: string }, operation?: string }} [options]
   */
  const transferFileOwner = async (fileToken, { owner = {}, operation = 'transfer file owner' } = {}) => {
    const token = String(fileToken ?? '').trim();
    if (!token) throw new Error(`${operation} 缺少 file_token`);
    const openId = String(owner?.openId || '').trim();
    const email = String(owner?.email || '').trim();
    const memberType = openId ? 'openid' : (email ? 'email' : '');
    if (!memberType) throw new Error(`${operation} 缺少 owner（openId / email）`);
    // ⚠️ SDK 资源名是 permissionMember（camelCase），不是 permission.member ——
    //    写错会报 `Cannot read properties of undefined (reading 'member')`（2026-11-10 真机事故）。
    const response = await client.drive.permissionMember.transferOwner({
      data: { member_type: memberType, member_id: openId || email },
      // ⚠️ 不通知对方（避免每张图都叮一下）；不删旧所有者（应用身份仍保留可见性，便于重跑覆盖）
      params: { type: 'file', need_notification: false },
      path: { token },
    });
    assertOk(response, operation);
    return { token, memberType };
  };

  /** 上传素材到多维表格素材库（仍属 drive media；由传入的 client 决定：gateway.uploadAttachment 用路由当前应用）。 */
  const uploadMedia = async ({ fileName, parentType = 'bitable_image', parentNode, size, file } = {}) => {
    return client.drive.media.uploadAll({
      data: { file_name: fileName, parent_type: parentType, parent_node: parentNode, size, file },
    });
  };

  return { downloadMedia, uploadDriveFile, listDriveFolder, moveDriveFile, deleteDriveFile, transferFileOwner, uploadMedia };
};

module.exports = { createDriveApi, extraOfAttachment };
