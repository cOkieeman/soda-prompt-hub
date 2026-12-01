(() => {
  "use strict";

  function aspectRatio(asset) {
    const {width, height} = asset || {};
    if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) return 1;
    // Extreme panoramas and strips retain the full image inside a usable frame.
    return Math.max(0.25, Math.min(4, width / height));
  }

  function layout(items, width, gap, targetHeight) {
    const available = Math.floor(width);
    if (!Number.isFinite(available) || available < 1) return items.map(() => 0);
    const spacing = Number.isFinite(gap) ? Math.max(0, gap) : 0;
    const target = Number.isFinite(targetHeight) ? Math.max(1, targetHeight) : 300;
    const ratios = items.map(aspectRatio);
    const widths = [];

    for (let start = 0; start < ratios.length;) {
      let end = start + 1;
      let sum = ratios[start];
      let height = available / sum;
      while (end < ratios.length && height > target) {
        const nextSpace = available - (end - start) * spacing;
        const nextSum = sum + ratios[end];
        const nextHeight = nextSpace / nextSum;
        if (nextSpace < end - start + 1 || height - target <= target - nextHeight) break;
        sum = nextSum;
        height = nextHeight;
        end++;
      }

      const count = end - start;
      const rowSpace = Math.floor(available - (count - 1) * spacing);
      const rowWidth = end < ratios.length ? rowSpace : Math.min(rowSpace, Math.max(count, Math.round(target * sum)));
      // Round cumulative edges so the final pixel cannot spill onto another flex line.
      let cumulative = 0;
      let lastEdge = 0;
      for (let i = start; i < end; i++) {
        cumulative += ratios[i];
        const edge = Math.min(rowWidth - (end - i - 1), Math.max(lastEdge + 1, Math.round(rowWidth * cumulative / sum)));
        widths.push(edge - lastEdge);
        lastEdge = edge;
      }
      start = end;
    }
    return widths;
  }

  window.SodaGalleryWallLayout = Object.assign(layout, {aspectRatio});
})();
