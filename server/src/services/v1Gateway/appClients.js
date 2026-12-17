'use strict';

/** gateway 的 client / drive 访问器：跟随应用路由器切换（额度用尽自动换应用）。 */
const { createDriveApi } = require('../driveApi');
const { FEISHU_APP_ROUTING } = require('../../config/feishuAppSwitch');
const { freshReadAccessors } = require('./freshRead');

/** 一次性把 client/drive/关键读访问器挂到 gateway 原型（gateway 文件只留一行）。 */
const installGatewayAccessors = (GatewayClass) => {
  Object.defineProperties(GatewayClass.prototype, appClientAccessors);
  Object.defineProperties(GatewayClass.prototype, freshReadAccessors);
};

const appClientAccessors = Object.freeze({
  client: Object.freeze({
    configurable: true,
    get() {
      // 2026-12-14：Bitable 调用计数（读/写按天）；镜像命中时不经过 client，天然不计。
      // eslint-disable-next-line global-require
      return require('../apiUsageCounter').instrumentClient(this._fixedClient || this.appRouter.getClient());
    },
  }),
  drive: Object.freeze({
    configurable: true,
    get() {
      if (this._fixedDrive) return this._fixedDrive;
      if (this._fixedClient) {
        if (!this._drive) this._drive = createDriveApi(this._fixedClient);
        return this._drive;
      }
      // 2026-12-15：云盘文件操作（文件夹/归档等）固定只用来财；Bitable 附件的上传素材不走这里，走 appRouter 当前应用。
      const source = FEISHU_APP_ROUTING.driveSource;
      if (!this._drive || this._driveSource !== source) {
        const client = typeof this.appRouter.getClientFor === 'function'
          ? this.appRouter.getClientFor(source) : this.appRouter.getClient();
        this._drive = createDriveApi(client);
        this._driveSource = source;
      }
      return this._drive;
    },
  }),
});

module.exports = { appClientAccessors, installGatewayAccessors };