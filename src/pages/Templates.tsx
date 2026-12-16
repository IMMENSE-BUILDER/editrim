import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { GlassButton, GlassCard, GlassTabs } from '@/components/liquid-glass';

import { SiteHeader, SiteFooter } from '../components/SiteChrome';
import { TemplateCard } from '../components/TemplateCard';
import { PagePreview } from '../components/PagePreview';
import { Modal } from '../components/Modal';
import { EditrimIcon } from '../components/EditrimIcon';
import { FormatGlyph } from '../components/FormatGlyph';
import { TEMPLATES, TEMPLATE_CATEGORIES } from '../lib/templates';
import type { Template } from '../lib/types';

type RatioFilter = 'all' | 'portrait' | 'square' | 'landscape';

const COLOR_FILTERS: { id: string; label: string; swatch: string; match: (hex: string) => boolean }[] = [
  { id: 'dark', label: 'Dark', swatch: '#14130F', match: hex => luminance(hex) < 0.24 },
  { id: 'cream', label: 'Light / Cream', swatch: '#F4F0E4', match: hex => luminance(hex) > 0.78 },
  { id: 'blue', label: 'Blue', swatch: '#2440F0', match: hex => hueMatches(hex, 195, 260) },
  { id: 'lime', label: 'Lime / Green', swatch: '#84CC16', match: hex => hueMatches(hex, 62, 165) },
  { id: 'coral', label: 'Red / Coral', swatch: '#E25038', match: hex => hueMatches(hex, 340, 360) || hueMatches(hex, 0, 28) },
  { id: 'gold', label: 'Gold / Amber', swatch: '#D99B26', match: hex => hueMatches(hex, 28, 62) },
];

function parseHexRgb(raw: string): [number, number, number] | null {
  const m = raw.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split('').map(c => c + c).join('') : m[1];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function luminance(hex: string): number {
  const rgb = parseHexRgb(hex);
  if (!rgb) return 0.5;
  return (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
}

function hueMatches(hex: string, minH: number, maxH: number): boolean {
  const rgb = parseHexRgb(hex);
  if (!rgb) return false;
  const r = rgb[0] / 255;
  const g = rgb[1] / 255;
  const b = rgb[2] / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d < 0.12) return false;
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h = Math.round(h * 60);
  if (h < 0) h += 360;
  return h >= minH && h <= maxH;
}

function templateColors(t: Template): string[] {
  const out: string[] = [];
  const p = t.pages[0];
  if (!p) return out;
  if (p.background.kind === 'solid') out.push(p.background.color);
  else if (p.background.kind === 'linear') out.push(p.background.from, p.background.to);
  for (const el of p.elements.slice(0, 12)) {
    if (el.type === 'shape' && el.fill.kind === 'solid') out.push(el.fill.color);
    if (el.type === 'text') out.push(el.color);
  }
  return out;
}

export default function Templates() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const category = params.get('category') ?? 'All';
  const [query, setQuery] = useState('');
  const [ratio, setRatio] = useState<RatioFilter>('all');
  const [colorFilter, setColorFilter] = useState<string | null>(null);
  const [previewTpl, setPreviewTpl] = useState<Template | null>(null);

  useEffect(() => {
    document.title = 'Templates — Editrim';
  }, []);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const cf = colorFilter ? COLOR_FILTERS.find(c => c.id === colorFilter) : null;
    return TEMPLATES.filter(t => {
      const inCat = category === 'All' || t.category === category;
      const inQuery = !q || `${t.name} ${t.category} ${t.description} ${t.tags.join(' ')}`.toLowerCase().includes(q);
      const r = t.size.width / Math.max(1, t.size.height);
      const inRatio =
        ratio === 'all' ||
        (ratio === 'portrait' && r < 0.92) ||
        (ratio === 'square' && r >= 0.92 && r <= 1.08) ||
        (ratio === 'landscape' && r > 1.08);
      const inColor = !cf || templateColors(t).some(hex => cf.match(hex));
      return inCat && inQuery && inRatio && inColor;
    });
  }, [category, query, ratio, colorFilter]);

  const setCategory = (c: string) => {
    if (c === 'All') setParams({});
    else setParams({ category: c });
  };

  const surprise = () => {
    const pick = TEMPLATES[Math.floor(Math.random() * TEMPLATES.length)];
    navigate(`/editor/new?template=${pick.id}`);
  };

  const hasExtraFilters = ratio !== 'all' || Boolean(colorFilter);

  return (
    <div className="gallery-page">
      <SiteHeader />

      <div className="gallery-hero">
        <h1>Templates</h1>
      </div>

      <div className="gallery-bar">
        <div className="gallery-bar-inner">
          <div className="gallery-filters" role="tablist" aria-label="Template categories">
            {TEMPLATE_CATEGORIES.map(c => (
              <button
                key={c}
                className={`gallery-filter ${category === c ? 'active' : ''}`}
                onClick={() => setCategory(c)}
                aria-selected={category === c}
                role="tab"
              >
                <FormatGlyph name={c} size="micro" /> {c}
              </button>
            ))}
          </div>
          <div className="gallery-search">
            <EditrimIcon name="search" size={15} />
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search templates"
              aria-label="Search templates"
            />
          </div>
        </div>

        <div className="gallery-facets" aria-label="Additional template filters">
          <div className="gallery-facet-group">
            <span className="gallery-facet-label">Format</span>
            <GlassTabs<RatioFilter>
              size="sm"
              className="gallery-format-tabs"
              aria-label="Format filter"
              value={ratio}
              onValueChange={setRatio}
              options={[
                { value: 'all', label: 'Any' },
                { value: 'portrait', label: 'Portrait' },
                { value: 'square', label: 'Square' },
                { value: 'landscape', label: 'Landscape' },
              ]}
            />
          </div>

          <div className="gallery-facet-group">
            <span className="gallery-facet-label">Colour</span>
            {COLOR_FILTERS.map(cf => (
              <button
                key={cf.id}
                type="button"
                className={`gallery-swatch ${colorFilter === cf.id ? 'active' : ''}`}
                style={{ background: cf.swatch }}
                title={cf.label}
                aria-label={`Filter by ${cf.label}`}
                aria-pressed={colorFilter === cf.id}
                onClick={() => setColorFilter(prev => (prev === cf.id ? null : cf.id))}
              />
            ))}
            {hasExtraFilters && (
              <GlassButton
                material="clear"
                size="sm"
                pull={false}
                className="gallery-chip is-clear !h-7 !px-3"
                onClick={() => { setRatio('all'); setColorFilter(null); }}
              >
                Reset
              </GlassButton>
            )}
          </div>
        </div>
      </div>

      <div className="gallery-body">
        <div className="gallery-count">
          {results.length} {results.length === 1 ? 'template' : 'templates'}
          {category !== 'All' ? ` in ${category}` : ''}
          {query ? ` matching “${query}”` : ''}
        </div>

        {results.length > 0 ? (
          <div className="gallery-grid" key={`${category}-${ratio}-${colorFilter ?? 'any'}`}>
            {results.map(t => (
              <div key={t.id} className="gallery-card-wrap">
                <TemplateCard template={t} onPreview={() => setPreviewTpl(t)} to={`/editor/new?template=${t.id}`} lazy />
                <button
                  type="button"
                  className="gallery-preview-btn"
                  onClick={() => setPreviewTpl(t)}
                  title={`Preview ${t.name}`}
                >
                  <EditrimIcon name="eye" size={13} /> Preview
                </button>
              </div>
            ))}
          </div>
        ) : (
          <GlassCard blur={6} tint={0.66} className="gallery-empty rounded-[24px]">
            <h3>Nothing here yet.</h3>
            <p>Try another category, colour, or search. Or start with a blank canvas.</p>
            <GlassButton
              material="tinted"
              size="md"
              className="bg-[#2440F0] text-white"
              onClick={() => { setQuery(''); setCategory('All'); setRatio('all'); setColorFilter(null); }}
              style={{ marginTop: 18 }}
            >
              Clear filters
            </GlassButton>
          </GlassCard>
        )}
      </div>

      <Modal
        open={Boolean(previewTpl)}
        onClose={() => setPreviewTpl(null)}
        title={previewTpl?.name ?? 'Template preview'}
        subtitle={previewTpl ? `${previewTpl.category} · ${previewTpl.size.width} × ${previewTpl.size.height} px · ${previewTpl.pages.length} ${previewTpl.pages.length === 1 ? 'page' : 'pages'}` : ''}
        width={680}
        footer={
          previewTpl ? (
            <>
              <GlassButton material="clear" size="sm" onClick={() => setPreviewTpl(null)}>Close</GlassButton>
              <GlassButton
                material="tinted"
                size="sm"
                className="bg-[#2440F0] text-white"
                onClick={() => navigate(`/editor/new?template=${previewTpl.id}`)}
              >
                Customize this template
              </GlassButton>
            </>
          ) : null
        }
      >
        {previewTpl && (
          <div className="tpl-preview-modal">
            <div className="tpl-preview-stage" style={{ maxWidth: previewTpl.size.width >= previewTpl.size.height ? 580 : 340 }}>
              <PagePreview page={previewTpl.pages[0]} size={previewTpl.size} />
            </div>
            <p className="tpl-preview-desc">{previewTpl.description}</p>
            <div className="tpl-preview-tags">
              {previewTpl.tags.slice(0, 8).map(tag => <span key={tag}>{tag}</span>)}
            </div>
          </div>
        )}
      </Modal>

      <GlassCard blur={6} tint={0.68} className="gallery-cta rounded-[26px]">
        <div>
          <h2>Can’t find the right starting point?</h2>
          <p>Open a blank canvas at any size, or let us pick a template at random.</p>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <GlassButton material="clear" size="md" onClick={surprise} icon={<EditrimIcon name="shuffle" size={15} />} iconPosition="start">
            Surprise me
          </GlassButton>
          <GlassButton
            asChild
            material="tinted"
            size="md"
            className="bg-[#2440F0] text-white dark:bg-[#5B7CFF]"
            icon={<EditrimIcon name="arrowUpRight" size={16} />}
          >
            <Link to="/editor/new">Start from blank</Link>
          </GlassButton>
        </div>
      </GlassCard>

      <SiteFooter />
    </div>
  );
}
