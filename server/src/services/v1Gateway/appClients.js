'use strict';

/** gateway 的 client / drive 访问器：跟随应用路由器切换（额度用尽自动换应用）。 */
const { createDriveApi } = require('../driveApi');

const appClientAccessors = Object.freeze({
  client: Object.freeze({
    configurable: true,
    get() {
      return this._fixedClient || this.appRouter.getClient();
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
      const source = this.appRouter.currentSource();
      if (!this._drive || this._driveSource !== source) {
        this._drive = createDriveApi(this.client);
        this._driveSource = source;
      }
      return this._drive;
    },
  }),
});

module.exports = { appClientAccessors };