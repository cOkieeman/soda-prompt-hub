from __future__ import annotations

from prompt_hub.web_resources import read_web_asset

GALLERY_STYLES = (
    f"<style>{read_web_asset('gallery.css')}\n{read_web_asset('gallery_viewer.css')}</style>"
)
GALLERY_SCRIPT = (
    f"<script>{read_web_asset('gallery_wall_layout.js')}\n"
    f"{read_web_asset('gallery.js')}\n{read_web_asset('gallery_viewer.js')}</script>"
)

GALLERY_HTML = r"""
<section class="gallery-page" id="galleryPage" hidden aria-labelledby="galleryTitle">
  <header class="gallery-heading"><div><span class="eyebrow">作品与参考</span><h1 id="galleryTitle">本地画廊</h1></div><p>留住自己的作品，也整理值得研究的图片。选好参考用途，让它帮助下一次场景设计和画风搭配。</p></header>
  <div class="gallery-toolbar">
    <div class="gallery-kind-tabs" role="group" aria-label="图片分类"><button type="button" data-gallery-kind="all" aria-pressed="true">全部</button><button type="button" data-gallery-kind="work" aria-pressed="false">我的作品</button><button type="button" data-gallery-kind="reference" aria-pressed="false">收集参考</button></div>
    <div class="gallery-view-actions"><button id="galleryFilterToggle" type="button" aria-controls="gallerySearchForm" aria-expanded="false">筛选</button><button id="galleryClearFilters" type="button" hidden>清除筛选</button><button id="galleryManage" type="button" aria-pressed="false" hidden>整理作品</button><button id="galleryRefresh" type="button">刷新</button></div>
  </div>
  <form id="gallerySearchForm" class="gallery-search"><label><span class="sr-only">搜索画廊</span><input id="galleryQuery" type="search" maxlength="500" placeholder="名称、图集、标签、作者或备注"></label><label><span class="sr-only">图集</span><select id="galleryAlbum"><option value="">全部图集</option></select></label><label><span class="sr-only">按底模筛选</span><select id="galleryModelFilter"><option value="">全部底模</option></select></label><label><span class="sr-only">按 LoRA 筛选</span><select id="galleryLoraFilter"><option value="">全部 LoRA</option></select></label><label class="gallery-check"><input id="galleryFavoriteOnly" type="checkbox">只看收藏</label><button type="submit">搜索</button></form>
  <details class="gallery-import-panel" id="galleryImportPanel"><summary>添加图片与目录</summary><div class="gallery-import-grid">
    <form id="galleryRootForm"><h2>映射已有目录</h2><p>原图留在原目录，不会复制、移动或修改。Hub 只保存缩略图、索引和你确认的分析。</p><label>目录路径<input id="galleryRootPath" required maxlength="2000" placeholder="当前电脑可访问的绝对目录或已挂载共享目录"></label><div class="gallery-form-pair"><label>显示名称<input id="galleryRootLabel" maxlength="160" placeholder="例如：我的 Krea 2 作品"></label><label>默认分类<select id="galleryRootKind"><option value="work">我的作品</option><option value="reference">收集参考</option></select></label></div><label class="gallery-check"><input id="galleryRootRecursive" type="checkbox" checked>包含子目录</label><button type="submit" class="gallery-primary">登记并扫描</button></form>
    <form id="galleryUploadForm"><h2>添加选中的图片</h2><p>选择少量图片加入画廊，方便收藏、备注和用于创作参考。</p><label>选择图片<input id="galleryUploadFiles" type="file" accept="image/png,image/jpeg,image/webp" multiple required></label><label>分类<select id="galleryUploadKind"><option value="reference">收集参考</option><option value="work">我的作品</option></select></label><button type="submit">添加图片</button></form>
  </div><div class="gallery-root-list" id="galleryRoots"></div><div class="gallery-job-list" id="galleryJobs"></div></details>
  <p class="gallery-status" id="galleryStatus" role="status" aria-live="polite">正在读取本地画廊…</p>
  <div class="gallery-grid" id="galleryGrid"></div>
  <nav class="gallery-pagination" aria-label="画廊分页"><button id="galleryPrevious" type="button" aria-controls="galleryGrid" disabled>上一页</button><span class="gallery-page-info"><span id="galleryPageCount">0 张</span><small id="galleryPagingStatus" role="status"></small></span><button id="galleryNext" type="button" aria-controls="galleryGrid" disabled>下一页</button></nav>
</section>
<dialog id="galleryViewerDialog" aria-labelledby="galleryViewerTitle">
  <div class="gallery-viewer-stage" id="galleryViewerStage">
    <div id="galleryViewerImageMount"></div>
    <p id="galleryViewerMessage" role="status"></p>
  </div>
  <footer class="gallery-viewer-bar">
    <div class="gallery-viewer-caption">
      <h2 id="galleryViewerTitle" data-i18n-ignore aria-live="polite"></h2>
      <p id="galleryViewerNote" role="status"></p>
      <p id="galleryViewerPageStatus" role="status"></p>
    </div>
    <div class="gallery-viewer-nav" id="galleryViewerNav">
      <button type="button" id="galleryViewerPrevious" aria-label="上一件作品" aria-keyshortcuts="ArrowLeft"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m13 6-6 6 6 6M7 12h13"/></svg></button>
      <span id="galleryViewerCount" data-i18n-ignore></span>
      <button type="button" id="galleryViewerNext" aria-label="下一件作品" aria-keyshortcuts="ArrowRight"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m11 6 6 6-6 6M17 12H4"/></svg></button>
    </div>
    <button type="button" id="galleryViewerDetails">作品详情</button>
    <button type="button" id="galleryViewerClose" aria-label="关闭大图" autofocus><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
  </footer>
</dialog>
<dialog class="gallery-detail-dialog" id="galleryDetailDialog" aria-labelledby="galleryDetailTitle">
  <div class="gallery-detail-layout">
    <div class="gallery-detail-image">
      <div class="gallery-detail-stage"><img id="galleryDetailImage" alt="画廊图片"></div>
      <div class="gallery-detail-stage-foot"><p id="galleryDetailAvailability"></p><a id="galleryOpenOriginal" target="_blank" rel="noreferrer">打开原图 ↗</a></div>
    </div>
    <div class="gallery-detail-fields">
      <div class="gallery-detail-head">
        <div class="gallery-detail-head-copy">
          <span class="gallery-detail-kicker"><span class="eyebrow" id="galleryDetailKind">图片</span><span class="gallery-detail-kicker-en">SELECTED WORK</span></span>
          <h2 id="galleryDetailTitle">图片详情</h2>
          <div class="gallery-detail-chips" id="galleryDetailChips"></div>
          <p class="gallery-detail-note-preview" id="galleryDetailNotePreview" hidden></p>
        </div>
        <button id="galleryDetailClose" type="button" aria-label="关闭图片详情" autofocus>×</button>
      </div>
      <div class="gallery-detail-scroll">
        <div class="gallery-quick-bar" id="galleryQuickBar">
          <button type="button" id="galleryQuickFavorite" aria-pressed="false">♡ 收藏</button>
          <button type="button" id="galleryQuickEdit">编辑信息</button>
          <button type="button" id="galleryQuickAnalyze">AI 拆解</button>
        </div>
        <section class="gallery-generation-panel" aria-labelledby="galleryGenerationTitle">
          <div class="gallery-section-head"><h3 id="galleryGenerationTitle">生成资料</h3><span class="gallery-section-en">GENERATION DATA</span></div>
          <p class="gallery-note" id="galleryEvidenceScope"></p>
          <div id="galleryGenerationContent"></div>
          <ul id="galleryEvidenceWarnings" class="gallery-evidence-warnings"></ul>
          <details id="galleryProjectSnapshot" hidden><summary>关联项目的计划设置</summary><p class="gallery-note">这是项目保存的计划，不代表这张图实际执行了这些参数。</p><pre id="galleryProjectSnapshotData"></pre></details>
        </section>
        <details class="gallery-accordion" id="galleryEditAccordion">
          <summary><span>编辑作品信息</span><small>EDIT METADATA</small></summary>
          <form id="galleryAssetForm"><label>名称<input id="galleryAssetTitle" maxlength="300" placeholder="输入作品标题"></label><div class="gallery-form-classify-row"><label>分类<select id="galleryAssetKind"><option value="work">我的作品</option><option value="reference">收集参考</option></select></label><label class="gallery-check"><input id="galleryAssetFavorite" type="checkbox">收藏</label></div><div class="gallery-form-pair"><label>作者<input id="galleryAssetAuthor" maxlength="300" placeholder="可选"></label><label>来源链接<input id="galleryAssetSource" type="url" maxlength="2000" placeholder="https://…"></label></div><div class="gallery-chip-field"><span>标签</span><input id="galleryAssetTags" type="hidden" maxlength="3000"><div class="gallery-chip-editor" id="galleryTagsChipBox"><input id="galleryTagChipInput" class="gallery-chip-input" type="text" placeholder="输入标签按回车添加…"></div></div><div class="gallery-chip-field"><span>图集</span><input id="galleryAssetAlbums" type="hidden" maxlength="2000"><div class="gallery-chip-editor" id="galleryAlbumsChipBox"><input id="galleryAlbumChipInput" class="gallery-chip-input" type="text" placeholder="输入或点选图集…"></div><div class="gallery-album-quick-picks" id="galleryAlbumQuickPicks" hidden></div></div><label>备注<textarea id="galleryAssetNote" maxlength="6000" rows="3" placeholder="记录镜头、光线、搭配心得等"></textarea></label><label>关联项目<select id="galleryAssetProject"><option value="">不关联</option></select></label><button type="submit" class="gallery-primary">保存修改</button></form>
        </details>
        <details class="gallery-accordion" id="galleryRefAnalysisAccordion">
          <summary><span>创作参考与 AI 拆解</span><small>REFERENCE &amp; ANALYSIS</small></summary>
          <section class="gallery-reference-panel"><h3>加入创作参考</h3><label>目标项目<select id="galleryReferenceProject"></select></label><label>参考维度<select id="galleryReferencePurpose"><option value="style">画风</option><option value="composition">镜头与构图</option><option value="action">动作与互动</option><option value="lighting">光线</option><option value="scene">场景与空间</option><option value="all">整体参考</option></select></label><div class="gallery-inline-actions"><button type="button" id="galleryAddReference">加入参考</button><button type="button" id="galleryOpenProject">打开项目 →</button></div></section>
          <section class="gallery-analysis-panel"><h3>AI 画面拆解</h3><label>视觉模型<select id="galleryVisionModel"></select></label><button id="galleryAnalyze" type="button">开始分析</button><div id="galleryAnalysisContent"></div><button id="gallerySaveAnalysis" type="button" class="gallery-primary" hidden>保存分析</button></section>
        </details>
        <details class="gallery-accordion gallery-metadata"><summary><span>原始元数据</span><small>RAW METADATA</small></summary><pre id="galleryMetadata"></pre></details>
        <p class="gallery-status" id="galleryDetailStatus" role="status" aria-live="polite"></p>
      </div>
      <footer class="gallery-detail-foot">
        <button type="button" id="galleryDelete" class="gallery-danger-link">移除图片</button>
        <div class="gallery-detail-foot-cta" id="galleryFootCta"></div>
      </footer>
    </div>
  </div>
</dialog>
<dialog class="gallery-confirm-dialog" id="galleryDeleteDialog" aria-labelledby="galleryDeleteTitle" aria-describedby="galleryDeleteDescription">
  <h2 id="galleryDeleteTitle">从画廊移除这张图片？</h2>
  <p id="galleryDeleteName" data-i18n-ignore></p>
  <p id="galleryDeleteDescription">仅删除画廊索引、收藏与备注，保留磁盘原图。</p>
  <p class="gallery-status" id="galleryDeleteStatus" role="status" aria-live="polite"></p>
  <div class="gallery-inline-actions"><button type="button" id="galleryDeleteCancel" autofocus>取消</button><button type="button" id="galleryDeleteConfirm" class="gallery-primary">确认移除</button></div>
</dialog>
"""
