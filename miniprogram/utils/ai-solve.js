// 同一 DeepSeek Vision 模型分两次同步云调用：读图与解题各自拥有独立的 60s 窗口。
async function analyze(C, payload, onStage) {
  const vision = await C.call('aiAnalyzeWrong', { ...payload, op: 'visionExtract' });
  if (!vision || !vision.ok) return vision;
  if (typeof onStage === 'function') onStage('solving');
  const solvePayload = { op: 'solveExtracted', jobId: vision.jobId };
  let solved = await C.call('aiAnalyzeWrong', solvePayload);
  // 思考模式偶尔超过单次同步窗口：复用同一题面任务重试一次，
  // 不重新读图、不创建新 job，也不再扣 AI 额度。
  if (solved && !solved.ok && solved.code === 'ai_timeout' && solved.retryable && solved.jobId) {
    if (typeof onStage === 'function') onStage('retrying');
    solved = await C.call('aiAnalyzeWrong', {
      op: 'solveExtracted',
      jobId: solved.jobId,
      retryMode: 'compact'
    });
  }
  return solved;
}

module.exports = { analyze };
