    async function rebuild() {
      if(sourceSyncUi.busy || sourceSyncUi.rebuilding || sourceJobActive()) return;
      sourceSyncUi.rebuilding = true;
      sourceSyncUi.epoch++;
      sourceSyncUi.localMessage = true;
      lockSourceActions();
      const button = $('#importButton');
      const sourceMessage = $('#sourceSyncMessage');
      $('#sourceSyncDetails').innerHTML = '';
      $('#sourceSyncProgress').hidden = false;
      $('#sourceSyncProgress').removeAttribute('value');
      sourceMessage.dataset.tone = 'busy';
      button.disabled = true;
      button.textContent = '正在重建索引…';
      sourceMessage.textContent = '正在重建本地索引…';
      try {
        const response = await fetch('/api/import', {method: 'POST'});
        const result = await response.json();
        if (!response.ok) throw new Error(result.detail || `请求失败：${response.status}`);
        await refreshSourceViews({search:true});
        const failed = result.failed || [], skipped = result.skipped || [];
        const rebuilt = Object.keys(result.sources || {}).length;
        let message = `索引已更新，共 ${formatNumber(result.stats.entries)} 条资料`;
        if (rebuilt === 0) message = `没有任何来源被重建，现有 ${formatNumber(result.stats.entries)} 条资料保持不变`;
        if (skipped.length) message += `；${skipped.length} 个来源的本地目录不存在（${skipped.map(item => item.name).join('、')}）`;
        if (failed.length) message += `；${failed.length} 个来源本次失败：${failed.map(item => `${item.name} — ${item.message}`).join('；')}`;
        message += unresolvedMarkNotice(result);
        $('#sourceSyncDetails').innerHTML = unresolvedMarkDetails(result);
        sourceMessage.textContent = message;
        sourceMessage.dataset.tone = failed.length ? 'error' : 'success';
        $('#status').textContent = message;
      } catch (error) {
        sourceMessage.textContent = `重建失败：${error.message}`;
        sourceMessage.dataset.tone = 'error';
        $('#status').textContent = `重建失败：${error.message}`;
      } finally {
        button.disabled = false;
        button.textContent = '刷新本地资料';
        sourceSyncUi.rebuilding = false;
        $('#sourceSyncProgress').hidden = true;
        lockSourceActions();
      }
    }

    function sourceSyncError(error) {
      $('#sourceSyncMessage').dataset.tone = 'error';
      const continuing = sourceJobActive();
      $('#sourceSyncMessage').textContent = `${continuing ? '进度连接中断' : '操作未完成'}：${error.message}。${continuing ? '后台任务可能仍在运行，请重新连接进度，不要重复提交。' : '若请求已发出，请先刷新状态确认任务结果，再决定是否重试。'}`;
      $('#sourceSyncResume').hidden = !continuing;
      $('#sourceSyncProgress').hidden = true;
    }

    async function followSourceSyncJob(initialJob, onProgress = () => {}) {
      let job = initialJob;
      for (;;) {
        if(!job?.job_id || !['queued','running','completed','failed','canceled'].includes(job.status)) throw new Error('服务返回了无法识别的任务状态');
        renderSourceJob(job);
        onProgress(job);
        if(!sourceJobActive(job)) break;
        await new Promise(resolve => setTimeout(resolve,500));
        job = await fetchJsonWithTimeout(`/api/jobs/${encodeURIComponent(job.job_id)}`);
      }
      if(job.status !== 'completed') throw new Error(job.error || `资料更新${job.status === 'canceled' ? '已取消' : '失败'}`);
      return job.result || {};
    }

    async function runSourceSyncJob(body, onProgress = () => {}) {
      if(sourceSyncUi.busy || sourceSyncUi.rebuilding || sourceJobActive()) throw new Error('已有资料任务正在执行，请等待当前任务结束');
      sourceSyncUi.busy = true;
      sourceSyncUi.epoch++;
      sourceSyncUi.localMessage = false;
      lockSourceActions();
      $('#sourceSyncMessage').textContent = '正在建立更新任务…';
      $('#sourceSyncMessage').dataset.tone = 'busy';
      $('#sourceSyncDetails').innerHTML = '';
      $('#sourceSyncProgress').hidden = false;
      $('#sourceSyncProgress').removeAttribute('value');
      try {
        const payload = await fetchJsonWithTimeout('/api/sources/sync',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
        return await followSourceSyncJob(payload.job,onProgress);
      } catch(error) {
        sourceSyncError(error);
        throw error;
      } finally {
        sourceSyncUi.busy = false;
        lockSourceActions();
      }
    }

    async function resumeSourceSync() {
      if(sourceSyncUi.busy || sourceSyncUi.rebuilding || !sourceJobActive()) return;
      sourceSyncUi.busy = true;
      sourceSyncUi.epoch++;
      sourceSyncUi.localMessage = false;
      lockSourceActions();
      try {
        await followSourceSyncJob(sourceSyncUi.job);
      } catch(error) {
        sourceSyncError(error);
      } finally {
        sourceSyncUi.busy = false;
        lockSourceActions();
      }
      if(!sourceJobActive()) await loadSourceSyncStatus();
    }

    async function refreshSourceViews({search = false} = {}) {
      const updates = [loadStats(),loadSourceSyncStatus()];
      if(search) updates.push(searchPrompts());
      const results = await Promise.allSettled(updates);
      if(results.some(item => item.status === 'rejected')) $('#sourceSyncSummary').textContent = '任务结果已保留，但部分统计或搜索结果未能刷新。请稍后刷新状态，不必重复更新资料库。';
    }

    async function installRecommendedSources() {
      if (!homeMissingSources.length) return;
      const list = homeMissingSources.map(item => `• ${item.name}（${item.license === 'unknown' ? '上游未明确许可证，仅建议个人研究使用' : sourceLicenseLabel(item.license)}）`).join('\n');
      const visualNote = homeMissingSources.some(item => item.source_id === 'kisegaeningyou') ? '\n\n视觉参照库包含较多图片，下载时间和空间占用会更高。' : '';
      if (!confirm(`将以下公开资料下载到本机，并建立检索索引：\n\n${list}${visualNote}\n\n继续安装吗？`)) return;
      const button = $('#homeSourceInstall'), skip = $('#homeSourceSkip'), panel = $('#homeSourceProgress'), bar = $('#homeSourceProgressBar'), message = $('#homeSourceProgressMessage');
      button.disabled = true;
      skip.disabled = true;
      button.textContent = '正在安装…';
      panel.hidden = false;
      message.textContent = '正在建立后台任务…';
      try {
        const sourceIds = homeMissingSources.map(item => item.source_id);
        const result = await runSourceSyncJob({source_ids: sourceIds, clone_missing: true}, job => {
          bar.max = Math.max(Number(job.progress_total) || 1, 1);
          bar.value = Math.min(Number(job.progress_current) || 0, bar.max);
          message.textContent = job.progress_message || '正在准备资料…';
        });
        await refreshSourceViews({search:true});
        const failed = [...(result.sources || []).filter(item => item.status === 'failed'),...(result.index_failed || [])];
        if (failed.length) {
          message.textContent = `${failed.length} 个资料库没有安装成功：${failed.map(item => item.name).join('、')}。可以稍后重试。`;
        } else {
          message.textContent = `资料准备完成：新安装 ${result.cloned || 0} 个资料库，本地索引已经更新。`;
        }
      } catch (error) {
        message.textContent = `安装没有完成：${error.message}。请检查网络后重试。`;
      } finally {
        button.disabled = false;
        skip.disabled = false;
        button.textContent = '安装推荐资料库';
        lockSourceActions();
      }
    }

    function skipRecommendedSources() {
      if (!homeMissingSources.length) return;
      localStorage.setItem(sourceSetupSkipKey, sourceSetupSignature(homeMissingSources));
      $('#homeSourceSetup').hidden = true;
    }

    async function syncPublicSources(sourceId = '', button = $('#sourceSyncButton')) {
      const label = button.textContent;
      button.disabled = true;
      button.textContent = '正在检查资料源…';
      try {
        const result = await runSourceSyncJob({source_ids: sourceId ? [sourceId] : [], clone_missing: false});
        const epoch = sourceSyncUi.epoch;
        await refreshSourceViews();
        if(epoch === sourceSyncUi.epoch) $('#sourceSyncMessage').textContent = sourceSyncResultMessage(result);
      } catch (error) {
        sourceSyncError(error);
      } finally {
        button.disabled = false;
        button.textContent = label;
        lockSourceActions();
      }
    }

    async function cloneSource(sourceId, button) {
      const source = sourceSyncUi.sources.find(item => item.source_id === sourceId);
      if(!confirm(`拉取 ${source?.name || sourceId} 到本机并建立索引？${source?.source_id === 'kisegaeningyou' ? '该资料库含较多图片，可能需要几分钟。' : ''}\n许可证：${sourceLicenseLabel(source?.license || 'unknown')}。不会覆盖已有非空目录。`)) return;
      button.disabled = true;
      button.textContent = '拉取中';
      try {
        const result = await runSourceSyncJob({source_ids: [sourceId], clone_missing: true});
        const epoch = sourceSyncUi.epoch;
        await refreshSourceViews({search:true});
        if(epoch === sourceSyncUi.epoch) $('#sourceSyncMessage').textContent = sourceSyncResultMessage(result);
      } catch (error) {
        sourceSyncError(error);
      } finally {
        button.disabled = false;
        button.textContent = '拉取';
        lockSourceActions();
      }
    }
