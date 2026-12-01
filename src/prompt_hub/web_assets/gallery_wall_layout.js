(() => {
  "use strict";

  function aspectRatio(asset) {
    const {width, height} = asset || {};
    if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) return 1;
    // Extreme panoramas and strips retain the full image inside a usable frame.
    return Math.max(0.25, Math.min(4, width / height));
  }

  function layout(items, width, gap, targetHeight, minCardWidth = 0) {
    const available = Math.floor(width);
    if (!Number.isFinite(available) || available < 1) return items.map(() => 0);
    const spacing = Number.isFinite(gap) ? Math.max(0, gap) : 0;
    const target = Number.isFinite(targetHeight) ? Math.max(1, targetHeight) : 300;
    const minimum = Number.isFinite(minCardWidth) ? Math.min(available, Math.max(0, Math.ceil(minCardWidth))) : 0;
    const ratios = items.map(aspectRatio);
    const widths = [];

    for (let start = 0; start < ratios.length;) {
      let end = start + 1;
      let sum = ratios[start];
      let height = available / sum;
      let minHeight = minimum / ratios[start];
      while (end < ratios.length && height > target) {
        const nextSpace = available - (end - start) * spacing;
        const nextSum = sum + ratios[end];
        const nextHeight = nextSpace / nextSum;
        // Every frame in a management row must have room for its title and controls.
        const nextMinHeight = Math.max(minHeight, minimum / ratios[end]);
        if (Math.floor(nextSpace) < nextMinHeight * nextSum) break;
        if (nextSpace < end - start + 1 || height - target <= target - nextHeight) break;
        sum = nextSum;
        height = nextHeight;
        minHeight = nextMinHeight;
        end++;
      }

      const count = end - start;
      const rowSpace = Math.floor(available - (count - 1) * spacing);
      // Rows with slender portraits reach a legible width at minHeight. Filling the rest of
      // a wide screen can otherwise stretch an isolated strip to several screens in height.
      const fitToContent = end === ratios.length || minHeight > target;
      const preferred = Math.max(count, Math.round(target * sum), Math.ceil(minHeight * sum));
      const rowWidth = fitToContent ? Math.min(rowSpace, preferred) : rowSpace;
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
