// 同一 DeepSeek Vision 模型分两次同步云调用：读图与解题各自拥有独立的 60s 窗口。
// 批次3-P1-11：支持阶段回调（vision/solving/retrying/done）与取消标记。
// 同步调用不可真正中止（wx.cloud.callFunction 无 abort），取消只在阶段间隙生效：
//   - vision 阶段取消：云端已创建 vision_ready job（额度已扣但未消费），下次点讲题
//     会被 findActiveVisionJob 复用（不重复扣费），直接继续解题；
//   - solving 阶段取消：云端同步调用继续跑——超时会自动退款并恢复 job，
//     成功则结果留库（下次进页直接展示）。
async function analyze(C, payload, hooks = {}) {
  // 兼容旧签名 analyze(C, payload, onStageFn)（search-camera / print / save-pipeline 仍传函数或省略）
  if (typeof hooks === 'function') hooks = { onStage: hooks };
  const onStage = typeof hooks.onStage === 'function' ? hooks.onStage : () => {};
  const isCancelled = typeof hooks.isCancelled === 'function' ? hooks.isCancelled : () => false;
  onStage('vision', 0.08);
  const vision = await C.call('aiAnalyzeWrong', { ...payload, op: 'visionExtract' });
  if (!vision || !vision.ok) return vision;
  if (isCancelled()) return { ok: false, code: 'cancelled', msg: '已停止等待' };
  onStage('solving', 0.45);
  const solvePayload = { op: 'solveExtracted', jobId: vision.jobId };
  let solved = await C.call('aiAnalyzeWrong', solvePayload);
  // 思考模式偶尔超过单次同步窗口：复用同一题面任务重试一次，
  // 不重新读图、不创建新 job，也不再扣 AI 额度。
  if (solved && !solved.ok && solved.code === 'ai_timeout' && solved.retryable && solved.jobId) {
    if (isCancelled()) return { ok: false, code: 'cancelled', msg: '已停止等待' };
    onStage('retrying', 0.85);
    solved = await C.call('aiAnalyzeWrong', {
      op: 'solveExtracted',
      jobId: solved.jobId,
      retryMode: 'compact'
    });
  }
  onStage('done', 1);
  return solved;
}

module.exports = { analyze };
