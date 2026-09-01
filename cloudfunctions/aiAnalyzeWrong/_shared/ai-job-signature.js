const crypto = require('crypto');

function stableValue(value) {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    const out = {};
    Object.keys(value).sort().forEach((key) => { out[key] = stableValue(value[key]); });
    return out;
  }
  return value;
}

function clean(value, max) {
  return String(value == null ? '' : value).slice(0, max);
}

function sign(job, status, quotaState, result, errorCode, errorMsg, secret) {
  if (!secret) return '';
  const expiresAtMs = job && job.expiresAt ? new Date(job.expiresAt).getTime() : 0;
  const payload = {
    openid: job && job._openid || '',
    wrongId: job && job.wrongId || '',
    userGrade: job && job.userGrade || '',
    hasReference: !!(job && job.hasReference),
    vision: job && job.vision || null,
    visionProvider: job && job.visionProvider || '',
    visionModel: job && job.visionModel || '',
    quotaDate: job && job.quotaDate || '',
    expiresAtMs: Number.isFinite(expiresAtMs) ? expiresAtMs : 0,
    status,
    quotaState,
    result: status === 'completed' ? (result || null) : null,
    reviewResult: ['review_ready', 'solving', 'solver_ready'].includes(status)
      ? (job && job.reviewResult || null) : null,
    checkAttempt: Number(job && job.checkAttempt) || 0,
    errorCode: status === 'failed' ? clean(errorCode, 60) : '',
    errorMsg: status === 'failed' ? clean(errorMsg, 200) : ''
  };
  // 新异步状态按需加入，旧任务没有这些字段时签名保持兼容。
  if (job && job.claimStatus) payload.claimStatus = clean(job.claimStatus, 30);
  if (status === 'solver_ready') {
    payload.solverOutput = clean(job && job.solverOutput, 60000);
    payload.solverUsage = job && job.solverUsage || null;
  }
  return crypto.createHmac('sha256', secret)
    .update(JSON.stringify(stableValue(payload)))
    .digest('hex');
}

function valid(job, secret) {
  const expected = sign(
    job, job && job.status, job && job.quotaState, job && job.result,
    job && job.errorCode, job && job.errorMsg, secret
  );
  const actual = String(job && job.signature || '');
  if (!expected || expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

module.exports = { sign, valid, stableValue };
