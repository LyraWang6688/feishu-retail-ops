'use strict';

const { ASYNC_JOBS, ASYNC_JOB_TYPES, classifyThrownError } = require('../config/asyncJobs');
const { SUBMIT_TOAST } = require('../config/submitToast');
const { submitToastUrl } = require('../utils/submitToast');

const createRetainedDeductionAsyncService = ({ deductionService, asyncJobs } = {}) => {
  if (!deductionService) throw new Error('RetainedDeductionAsyncService requires deductionService');
  if (!asyncJobs) throw new Error('RetainedDeductionAsyncService requires asyncJobs');

  const submit = async (payload = {}) => {
    const shaped = deductionService.validateShape(payload);
    const jobId = asyncJobs.jobIdFor(ASYNC_JOB_TYPES.RETAINED_DEDUCTION, shaped.requestId);
    const { job, created } = await asyncJobs.enqueue({
      jobId,
      type: ASYNC_JOB_TYPES.RETAINED_DEDUCTION,
      payload: {
        ...shaped,
        operatorOpenId: payload.operatorOpenId || '',
      },
      meta: {
        correlation: payload.correlation || {},
        step: ASYNC_JOBS.texts.stepLabels.retainedDeduction,
      },
    });
    if (!job) throw new Error('异步任务创建失败');
    if (created) {
      setImmediate(() => {
        void asyncJobs.run({
          jobId,
          run: async () => ({ ok: true, ...(await deductionService.execute({ ...payload, ...shaped })) }),
          classifyError: (error) => classifyThrownError(error, ASYNC_JOBS.retry),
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

module.exports = { createRetainedDeductionAsyncService };
