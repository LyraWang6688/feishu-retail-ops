'use strict';

/**
 * 客户往来客户姓名保存 —— 异步入口（2026-11-29）。
 *
 * 与工作台其他提交一致：
 *   · HTTP 只入队，返回 202 + job_id + 统一 toast 的 redirect_url；
 *   · worker 调用 CustomerFundsService.updateCustomer 写飞书；
 *   · 写失败进统一失败通知，不在 HTTP 里假装成功。
 */
const { ASYNC_JOBS, ASYNC_JOB_TYPES } = require('../config/asyncJobs');
const { SUBMIT_TOAST } = require('../config/submitToast');
const { CUSTOMER_FUNDS_TABLE } = require('../config/customerFunds');
const { submitToastUrl } = require('../utils/submitToast');

const createCustomerFundsAsyncService = ({ fundsService, asyncJobs } = {}) => {
  if (!fundsService) throw new Error('CustomerFundsAsyncService requires fundsService');
  if (!asyncJobs) throw new Error('CustomerFundsAsyncService requires asyncJobs');

  const submit = async ({ recordId, customer, contact, submitKey, correlation = {} } = {}) => {
    const id = String(recordId || '').trim();
    const key = String(submitKey || '').trim();
    if (!id) throw Object.assign(new Error('缺少客户往来记录'), { statusCode: 400 });
    if (!key) throw Object.assign(new Error('缺少 submitKey'), { statusCode: 400 });
    const name = String(customer == null ? '' : customer).trim();
    if (name.length > 50) throw Object.assign(new Error('客户姓名不能超过 50 个字'), { statusCode: 400 });
    const contactValue = contact === undefined ? undefined : String(contact == null ? '' : contact).trim();
    if (contactValue !== undefined && contactValue.length > 50) {
      throw Object.assign(new Error(CUSTOMER_FUNDS_TABLE.texts.contactTooLong), { statusCode: 400 });
    }

    const jobId = asyncJobs.jobIdFor(ASYNC_JOB_TYPES.CUSTOMER_FUNDS, key);
    const { job, created } = await asyncJobs.enqueue({
      jobId,
      type: ASYNC_JOB_TYPES.CUSTOMER_FUNDS,
      payload: { recordId: id, customer: name, ...(contactValue !== undefined ? { contact: contactValue } : {}) },
      meta: { correlation, step: ASYNC_JOBS.texts.stepLabels.customerFunds },
    });
    if (!job) throw new Error('异步任务创建失败');
    if (created) {
      setImmediate(() => {
        void asyncJobs.run({
          jobId,
          run: async () => ({ ok: true, ...(await fundsService.updateCustomer(id, name, contactValue)) }),
          // 单字段更新天然幂等；但失败后由她重新点，避免同一 key 自动重放成“已保存”假象。
          classifyError: (error) => ({
            retryable: false,
            message: String(error?.message || 'customer_funds_update_failed'),
          }),
        }).catch(() => undefined);
      });
    }
    return {
      jobId,
      reused: !created,
      status: job.status,
      toast: SUBMIT_TOAST.text,
      redirect_url: submitToastUrl(),
    };
  };

  return { submit };
};

module.exports = { createCustomerFundsAsyncService };
