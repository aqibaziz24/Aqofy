function isSafeUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export default async ({ req, res, error }) => {
  const apiKey = String(process.env.GIPHY_API_KEY || '').trim();
  if (!apiKey) {
    return res.json({ source: 'fallback', configured: false, items: [], nextOffset: 0, hasMore: false }, 200);
  }

  let body = {};
  try {
    if (req.bodyJson && typeof req.bodyJson === 'object') {
      body = req.bodyJson;
    } else if (typeof req.bodyText === 'string' && req.bodyText.trim()) {
      body = JSON.parse(req.bodyText);
    } else if (typeof req.body === 'string' && req.body.trim()) {
      body = JSON.parse(req.body);
    } else if (req.body && typeof req.body === 'object') {
      body = req.body;
    }
  } catch {
    body = {};
  }

  const qRaw = body.q ?? req.query?.q ?? '';
  const query = String(qRaw).replace(/\s+/g, ' ').trim().slice(0, 100);
  const rawOffset = Number(body.offset ?? req.query?.offset ?? 0);
  const rawLimit = Number(body.limit ?? req.query?.limit ?? 24);
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.min(4999, Math.floor(rawOffset))) : 0;
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.max(1, Math.min(30, Math.floor(rawLimit))) : 24;

  const endpoint = query
    ? 'https://api.giphy.com/v1/gifs/search'
    : 'https://api.giphy.com/v1/gifs/trending';
  const params = new URLSearchParams({
    api_key: apiKey,
    limit: String(limit),
    offset: String(offset),
    rating: 'pg-13',
    bundle: 'messaging_non_clips',
  });
  if (query) {
    params.set('q', query);
    params.set('lang', 'en');
  }

  try {
    const upstream = await fetch(`${endpoint}?${params.toString()}`, {
      headers: { Accept: 'application/json' },
    });
    if (!upstream.ok) {
      return res.json({ error: 'Giphy upstream error', status: upstream.status }, 502);
    }
    const payload = await upstream.json();
    const rawData = Array.isArray(payload?.data) ? payload.data : [];
    const items = [];

    for (const entry of rawData) {
      if (!entry || typeof entry !== 'object') continue;
      const imgs = entry.images || {};
      const previewUrl =
        [
          imgs.fixed_width_small?.webp,
          imgs.fixed_width_small?.url,
          imgs.fixed_width?.webp,
          imgs.fixed_width?.url,
          imgs.fixed_height_small?.webp,
          imgs.downsized?.url,
          imgs.original?.webp,
          imgs.original?.url,
        ].find(isSafeUrl) || '';
      const url =
        [
          imgs.fixed_width?.webp,
          imgs.downsized_medium?.url,
          imgs.fixed_width?.url,
          imgs.downsized?.url,
          imgs.original?.webp,
          imgs.original?.url,
        ].find(isSafeUrl) || previewUrl;
      if (!previewUrl || !url) continue;

      const title = String(entry.title || 'GIF').replace(/\s+GIF\s*$/i, '').trim() || 'GIF';
      items.push({
        id: String(entry.id || `giphy_${items.length}_${offset}`),
        title: title.slice(0, 64),
        previewUrl,
        url,
        width: Number(imgs.fixed_width?.width || imgs.original?.width || 200) || 200,
        height: Number(imgs.fixed_width?.height || imgs.original?.height || 140) || 140,
        source: 'giphy',
      });
    }

    const totalCount = Number(payload?.pagination?.total_count);
    const safeTotal = Number.isFinite(totalCount) && totalCount > 0 ? Math.min(totalCount, 4999) : offset + rawData.length;
    const nextOffset = offset + rawData.length;

    return res.json({
      source: 'giphy',
      configured: true,
      items,
      nextOffset,
      hasMore: rawData.length > 0 && nextOffset < safeTotal,
      totalCount: safeTotal,
    });
  } catch (err) {
    if (typeof error === 'function') error(String(err));
    return res.json({ error: 'Unable to load GIFs from Giphy.' }, 502);
  }
};
