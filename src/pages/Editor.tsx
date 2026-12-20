import { useContextActions, type MenuItems, type MenuPoint } from '../components/ContextActions';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator, GlassCard } from '@/components/liquid-glass';
import {
  ArrowLeft, Check, ChevronLeft, ChevronRight, Cloud, Copy, Download, HelpCircle,
  ImageUp, LayoutTemplate, Loader2, Maximize2, MessageSquare, Palette, PaintBucket, Play, Plus,
  Redo2, Share2, Shapes, SlidersHorizontal, Sparkles, Trash2, Type, Undo2, X,
} from 'lucide-react';
import { Logo } from '../components/Brand';
import { EditrimIcon, type EditrimIconName } from '../components/EditrimIcon';
import { Modal } from '../components/Modal';
import { OnboardingGuide } from '../components/OnboardingGuide';
import { workModeForDesign } from '../lib/onboarding';
import { PagePreview } from '../components/PagePreview';
import { BrandKitModal } from '../components/BrandKitModal';
import { ResizeStudio } from '../components/ResizeStudio';
import { HistoryDrawer } from '../components/HistoryDrawer';
import { BulkCreateModal } from '../components/BulkCreateModal';
import { CommandBar } from '../components/CommandBar';
import { InlineAiBar } from '../components/InlineAiBar';
import { SelectionToolbar } from '../components/SelectionToolbar';
import { PageGridView } from '../components/PageGridView';
import { CountdownTimerWidget, SpeakerNotesDrawer } from '../components/NotesTimerDrawer';
import { EditorTimeline } from '../components/EditorTimeline';
import { DesignCheckerDrawer } from '../components/DesignCheckerDrawer';
import { auditPage } from '../lib/designCheck';
import { useToast } from '../components/Toast';
import { useSurface } from '../hooks/useSurface';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { Switch } from '@/components/liquid-glass/controls/Switch';
import { Canvas, type ViewPrefs } from '../editor/Canvas';
import { Inspector } from '../editor/Inspector';
import { LeftPanel, type DrawSettings, type PanelTab } from '../editor/Panels';
import { ExportModal, ResizeModal, ShareModal, ShortcutsModal, WebsitePreviewModal } from '../editor/Modals';
import { CampaignModal } from '../components/CampaignModal';
import { CanvasContextMenu, type CanvasMenuState } from '../editor/ContextMenu';
import { createChart, createConnector, createImage, createQr, createShape, createSticky, createTable, createText } from '../editor/factory';
import { useEditor } from '../editor/useEditor';
import { addAsset, createDesign, fromTemplate, getBrand, getDesign, saveDesign } from '../lib/storage';
import { getTemplate } from '../lib/templates';
import { exportSelection } from '../lib/export';
import { copyStyle, pasteStyle, type StylePayload } from '../lib/styleClipboard';
import { saveComponent } from '../lib/components';
import { applyPaletteToPage, paletteFromElements } from '../lib/colors';
import { extractDesignColors, setBrandColors, setDocumentColors } from '../lib/colorHarmony';
import { recordAutoSnapshot } from '../lib/versionHistory';
import { toggleTheme } from '../lib/theme';
import type { StudioCommand } from '../lib/commands';
import type { Background, BrandKit, Design, El, ImageElement, Point } from '../lib/types';
import { clamp, compressImage, rotatedBBox, timeAgo, uid, unionRect } from '../lib/utils';

export default function Editor() {
  useSurface('neutral');
  const { id } = useParams();
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const [design, setDesign] = useState<Design | null>(null);
  const [missing, setMissing] = useState(false);
  const booted = useRef<string>('');

  useEffect(() => {
    if (!id) return;
    if (booted.current === id) return;
    booted.current = id;

    if (id === 'new') {
      const templateId = search.get('template');
      const t = templateId ? getTemplate(templateId) : undefined;
      if (t) {
        const created = fromTemplate(t);
        navigate(`/editor/${created.id}${window.location.hash}`, { replace: true });
        return;
      }
      const w = clamp(Number(search.get('w')) || 1080, 100, 6000);
      const h = clamp(Number(search.get('h')) || 1080, 100, 6000);
      const name = search.get('name') || (w === h ? 'Untitled square' : 'Untitled design');
      const created = createDesign({ title: name, width: w, height: h, category: 'Custom' });
      navigate(`/editor/${created.id}${window.location.hash}`, { replace: true });
      return;
    }

    const existing = getDesign(id);
    if (existing) setDesign(existing);
    else setMissing(true);
  }, [id, navigate, search]);

  if (missing) return <MissingDesign />;
  if (!design) return <EditorLoading />;
  return <EditorWorkspace key={design.id} initial={design} />;
}

function EditorLoading() {
  return (
    <div className="editor-skeleton" role="status" aria-live="polite" aria-label="Opening your canvas">
      <div className="ed-skel-topbar">
        <span className="skel skel-dot" />
        <span className="skel skel-line is-40" />
        <span className="skel skel-pill" />
        <span className="skel skel-pill is-short" />
      </div>
      <div className="ed-skel-body">
        <div className="ed-skel-rail">
          {Array.from({ length: 6 }).map((_, index) => (
            <span key={index} className="skel skel-tile" />
          ))}
        </div>
        <div className="ed-skel-panel">
          <span className="skel skel-line is-60" />
          <span className="skel skel-card" />
          <span className="skel skel-card" />
          <span className="skel skel-card" />
        </div>
        <div className="ed-skel-canvas">
          <span className="skel skel-artboard" />
        </div>
        <div className="ed-skel-inspector">
          <span className="skel skel-line is-50" />
          <span className="skel skel-field" />
          <span className="skel skel-field" />
          <span className="skel skel-field" />
        </div>
      </div>
      <p className="ed-skel-caption">Opening your canvas…</p>
    </div>
  );
}

function MissingDesign() {
  return (
    <div className="editor-missing">
      <Logo size={36} />
      <h1>This design isn’t here.</h1>
      <p>It may have been deleted, or it lives in a different browser. Editrim stores designs locally, not in the cloud.</p>
      <div>
        <Link to="/editor/new" className="btn btn-cobalt">Start a new design</Link>
        <Link to="/dashboard" className="btn btn-secondary">Your designs</Link>
      </div>
    </div>
  );
}

const TABS: { id: PanelTab; label: string; icon: EditrimIconName }[] = [
  { id: 'templates', label: 'Templates', icon: 'templates' },
  { id: 'ai', label: 'AI', icon: 'spark' },
  { id: 'elements', label: 'Elements', icon: 'elements' },
  { id: 'text', label: 'Text', icon: 'text' },
  { id: 'draw', label: 'Draw', icon: 'draw' },
  { id: 'animate', label: 'Animate', icon: 'animate' },
  { id: 'board', label: 'Board', icon: 'board' },
  { id: 'uploads', label: 'Uploads', icon: 'uploads' },
  { id: 'background', label: 'Background', icon: 'background' },
  { id: 'brand', label: 'Brand', icon: 'brand' },
];

function EditorWorkspace({ initial }: { initial: Design }) {
  const isMobile = useMediaQuery('(max-width: 760px)');
  const store = useEditor(initial);
  const { toast } = useToast();
  const navigate = useNavigate();
  const [panel, setPanel] = useState<PanelTab | null>(() => {
    if (typeof window !== 'undefined' && window.location.hash === '#ai') return 'ai';
    if (typeof window !== 'undefined' && window.location.hash === '#board') return 'board';
    if (initial.category === 'Whiteboard') return 'board';
    return typeof window !== 'undefined' && window.innerWidth > 1180 ? 'templates' : null;
  });
  const [sitePreviewOpen, setSitePreviewOpen] = useState(false);
  const [brand, setBrand] = useState<BrandKit>(() => getBrand());
  const [brandOpen, setBrandOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [resizeOpen, setResizeOpen] = useState(false);
  const [resizeStudioOpen, setResizeStudioOpen] = useState(false);
  const [campaignOpen, setCampaignOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [checkerOpen, setCheckerOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [focusMode, setFocusMode] = useState(false);
  const [panelW, setPanelW] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem('editrim_panel_w'));
      return Number.isFinite(n) && n >= 220 && n <= 480 ? n : 300;
    } catch {
      return 300;
    }
  });
  const [inspectorW, setInspectorW] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem('editrim_inspector_w'));
      return Number.isFinite(n) && n >= 220 && n <= 460 ? n : 272;
    } catch {
      return 272;
    }
  });

  useEffect(() => {
    try { localStorage.setItem('editrim_panel_w', String(panelW)); } catch { /* ignore */ }
  }, [panelW]);

  useEffect(() => {
    try { localStorage.setItem('editrim_inspector_w', String(inspectorW)); } catch { /* ignore */ }
  }, [inspectorW]);

  const startSidebarResize = useCallback((side: 'left' | 'right', e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = side === 'left' ? panelW : inspectorW;
    document.body.classList.add('is-resizing-panel');
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (side === 'left') {
        setPanelW(Math.max(220, Math.min(480, Math.round(startW + dx))));
      } else {
        setInspectorW(Math.max(220, Math.min(460, Math.round(startW - dx))));
      }
    };
    const onUp = () => {
      document.body.classList.remove('is-resizing-panel');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
  }, [inspectorW, panelW]);
  const [density, setDensity] = useState<'comfortable' | 'compact'>(() => {
    try {
      return localStorage.getItem('editrim_density') === 'compact' ? 'compact' : 'comfortable';
    } catch {
      return 'comfortable';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('editrim_density', density);
    } catch {
      // Private browsing can reject storage; the choice still applies for this session.
    }
  }, [density]);
  const actions = useContextActions();
  const [menuDraft, setMenuDraft] = useState<{
    label: string; value: string; duration?: boolean; save: (value: string) => void;
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<CanvasMenuState | null>(null);
  const [styleClipboard, setStyleClipboard] = useState<StylePayload | null>(null);
  const [clipboardHas, setClipboardHas] = useState(false);
  const [componentDraft, setComponentDraft] = useState<{ name: string; elements: El[]; width: number; height: number } | null>(null);
  const [commentTarget, setCommentTarget] = useState<{ pageId: string; elementId?: string; x: number; y: number } | null>(null);
  const [commentText, setCommentText] = useState('');
  const [aiFocus, setAiFocus] = useState<{ focus: 'write' | 'translate'; nonce: number } | null>(null);
  const [drawSettings, setDrawSettings] = useState<DrawSettings>(() => ({
    tool: 'pen',
    color: brand.colors[0] ?? '#14130F',
    size: 8,
    smoothing: 50,
    shapeAssist: true,
  }));
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [presentMenuOpen, setPresentMenuOpen] = useState(false);
  const [canvasTransforming, setCanvasTransforming] = useState(false);
  const [croppingId, setCroppingId] = useState<string | null>(null);
  const [gridOpen, setGridOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [timerOpen, setTimerOpen] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [previewTime, setPreviewTime] = useState<number | null>(null);
  const [inspectorTabOverride, setInspectorTabOverride] = useState<{ tab: 'design' | 'layers'; nonce: number } | null>(null);
  const [pageStyleClipboard, setPageStyleClipboard] = useState<{ background: Background; palette: string[] } | null>(null);
  const [viewPrefs, setViewPrefs] = useState<ViewPrefs>(() => {
    try {
      const raw = localStorage.getItem('editrim_view_prefs');
      if (raw) return { rulers: false, margins: false, bleed: false, guides: true, grid: true, snap: true, ...JSON.parse(raw) };
    } catch {
      // ignore storage errors
    }
    return { rulers: false, margins: false, bleed: false, guides: true, grid: true, snap: true };
  });

  useEffect(() => {
    try {
      localStorage.setItem('editrim_view_prefs', JSON.stringify(viewPrefs));
    } catch {
      // ignore storage errors
    }
  }, [viewPrefs]);
  const clipboard = useRef<El[]>([]);
  const errorShown = useRef(false);

  const design = store.design;
  const designLive = useRef(design);
  designLive.current = design;

  const copySelection = useCallback(() => {
    if (!store.selected.length) return;
    clipboard.current = structuredClone(store.selected);
    setClipboardHas(true);
    toast('Copied');
  }, [store.selected, toast]);

  const pasteClipboard = useCallback((at?: Point) => {
    if (!clipboard.current.length) return;
    let copies = clipboard.current.map(el => ({
      ...structuredClone(el),
      id: uid(el.type),
      x: el.x + 24,
      y: el.y + 24,
    })) as El[];
    const groupIds = new Map<string, string>();
    copies.forEach(el => {
      if (el.groupId && !groupIds.has(el.groupId)) groupIds.set(el.groupId, uid('g'));
    });
    copies = copies.map(el => (el.groupId ? { ...el, groupId: groupIds.get(el.groupId) } : el));
    if (at) {
      const bounds = unionRect(copies.map(el => rotatedBBox(el)));
      if (bounds) {
        const dx = at.x - (bounds.x + bounds.w / 2);
        const dy = at.y - (bounds.y + bounds.h / 2);
        copies = copies.map(el => ({ ...el, x: el.x + dx, y: el.y + dy }));
      }
    }
    store.addElements(copies);
    clipboard.current = structuredClone(copies);
    setClipboardHas(true);
  }, [store]);

  const copyStyleSelection = useCallback((elementId?: string) => {
    const el = (elementId ? store.page.elements.find(item => item.id === elementId) : null) ?? store.selected[0];
    if (!el) return;
    const payload = copyStyle(el);
    setStyleClipboard(payload);
    toast(`Copied ${payload.label}`);
  }, [store.page.elements, store.selected, toast]);

  const pasteStyleSelection = useCallback(() => {
    if (!styleClipboard) return;
    const updates: Record<string, Partial<El>> = {};
    store.selected.forEach(el => {
      if (el.locked) return;
      const patch = pasteStyle(el, styleClipboard);
      if (patch) updates[el.id] = patch;
    });
    if (!Object.keys(updates).length) {
      toast(`Select a ${styleClipboard.type} layer to paste this ${styleClipboard.label}`, 'error');
      return;
    }
    store.updateElements(updates);
    toast(`Pasted ${styleClipboard.label}`);
    setContextMenu(null);
  }, [styleClipboard, store, toast]);

  const openComponentDialog = useCallback(() => {
    if (!store.selected.length) return;
    const bounds = unionRect(store.selected.map(el => rotatedBBox(el)));
    if (!bounds) return;
    setComponentDraft({
      name: 'New component',
      elements: store.selected.map(el => ({
        ...structuredClone(el),
        x: el.x - bounds.x,
        y: el.y - bounds.y,
      })),
      width: Math.max(1, Math.ceil(bounds.w)),
      height: Math.max(1, Math.ceil(bounds.h)),
    });
    setContextMenu(null);
  }, [store.selected]);

  const saveComponentDraft = useCallback(() => {
    if (!componentDraft) return;
    try {
      const component = saveComponent(componentDraft.name, componentDraft.elements, componentDraft.width, componentDraft.height);
      store.groupSelected();
      setComponentDraft(null);
      setPanel('elements');
      toast(`“${component.name}” saved — insert it from Elements`);
    } catch {
      toast('Could not save the component — browser storage is full', 'error');
    }
  }, [componentDraft, store, toast]);

  const openComment = useCallback((elementId?: string, point?: Point) => {
    let anchorId = elementId;
    let x = point?.x ?? 24;
    let y = point?.y ?? 24;
    if (elementId) {
      const el = store.page.elements.find(item => item.id === elementId);
      if (el) {
        x = el.x + el.w;
        y = el.y + 12;
      }
    } else if (!point) {
      const el = store.selected[0];
      if (el) {
        anchorId = el.id;
        x = el.x + el.w;
        y = el.y + 12;
      }
    }
    x = clamp(x, 14, store.design.size.width - 14);
    y = clamp(y, 14, store.design.size.height - 14);
    setCommentTarget({ pageId: store.page.id, elementId: anchorId, x, y });
    setCommentText('');
    setContextMenu(null);
  }, [store.page, store.selected, store.design.size.width, store.design.size.height]);

  const openCommentThread = useCallback((target: { elementId?: string; x: number; y: number }) => {
    setCommentTarget({ pageId: store.page.id, elementId: target.elementId, x: target.x, y: target.y });
    setCommentText('');
  }, [store.page.id]);

  const postComment = useCallback(() => {
    if (!commentTarget || !commentText.trim()) return;
    store.addComment({
      pageId: commentTarget.pageId,
      elementId: commentTarget.elementId,
      x: commentTarget.x,
      y: commentTarget.y,
      text: commentText.trim(),
      author: 'You',
    });
    setCommentText('');
    toast('Comment added');
  }, [commentTarget, commentText, store, toast]);

  const applyColorsToSelection = useCallback(async () => {
    const elements = store.selected.filter(el => !el.hidden);
    if (!elements.length) return;
    setContextMenu(null);
    const palette = await paletteFromElements(elements);
    if (!palette.length) {
      toast('No usable colors in this selection', 'error');
      return;
    }
    store.updatePage(page => applyPaletteToPage(page, palette));
    toast(`Applied ${palette.length} ${palette.length === 1 ? 'color' : 'colors'} to the page — undo with Ctrl+Z`);
  }, [store, toast]);

  const downloadSelection = useCallback(async () => {
    const elements = store.selected.filter(el => !el.hidden);
    if (!elements.length) return;
    setContextMenu(null);
    try {
      await exportSelection(design, elements, store.page);
      toast('Selection downloaded as a transparent PNG');
    } catch {
      toast('Could not download this selection', 'error');
    }
  }, [design, store.page, store.selected, toast]);

  const focusAi = useCallback((focus: 'write' | 'translate') => {
    setPanel('ai');
    setAiFocus({ focus, nonce: Date.now() });
    setContextMenu(null);
  }, []);

  const openElementMenu = useCallback((point: MenuPoint, el: El, fromLayers = false) => {
    let ids = store.selectedIds;
    if (el.groupId && !fromLayers) {
      ids = store.page.elements.filter(item => item.groupId === el.groupId && !item.hidden).map(item => item.id);
    } else if (!store.selectedIds.includes(el.id)) {
      ids = [el.id];
    }
    store.setSelectedIds(ids);
    setContextMenu({ ...point, kind: 'element', elementId: el.id });
  }, [store]);

  const openCanvasMenu = useCallback((position: MenuPoint, point: Point) => {
    setContextMenu({ ...position, kind: 'page', pagePoint: point });
  }, []);

  useEffect(() => {
    document.title = `${design.title || 'Untitled'} — Editrim`;
    return () => {
      document.title = 'Editrim — Design anything. Beautifully.';
    };
  }, [design.title]);

  useEffect(() => {
    setDocumentColors(extractDesignColors(design.pages));
  }, [design.pages]);

  useEffect(() => {
    setBrandColors(brand.colors);
  }, [brand.colors]);

  /* ---------- autosave ---------- */
  useEffect(() => {
    setSaveState('saving');
    const t = window.setTimeout(() => {
      try {
        saveDesign(design);
        setSaveState('saved');
      } catch {
        setSaveState('error');
        if (!errorShown.current) {
          errorShown.current = true;
          toast('Local storage is full. Export this design before adding more.', 'error');
        }
      }
    }, 500);
    return () => window.clearTimeout(t);
  }, [design, toast]);

  /* ---------- version history ---------- */
  useEffect(() => {
    const first = window.setTimeout(() => { void recordAutoSnapshot(designLive.current); }, 4000);
    const timer = window.setInterval(() => { void recordAutoSnapshot(designLive.current); }, 120_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, []);

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const isTyping = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
    };

    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) {
        if (e.key === 'Escape') (e.target as HTMLElement).blur();
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const code = e.code;

      if (mod && key === 'k') {
        e.preventDefault();
        setCommandOpen(v => !v);
        return;
      }
      if (!mod && !e.shiftKey && key === '/') {
        e.preventDefault();
        setCommandOpen(true);
        return;
      }
      /* Focus mode: fade the chrome so the canvas is the only thing in the room. */
      if (!mod && !e.altKey && !e.shiftKey && key === 'f') {
        e.preventDefault();
        setFocusMode(v => !v);
        return;
      }
      /* Density: compact panels for small screens and long sessions. */
      if (!mod && e.shiftKey && key === 'd') {
        e.preventDefault();
        setDensity(current => (current === 'compact' ? 'comfortable' : 'compact'));
        return;
      }
      if (!mod && e.shiftKey && key === 'r') {
        e.preventDefault();
        setViewPrefs(p => ({ ...p, rulers: !p.rulers }));
        return;
      }
      if (!mod && e.shiftKey && (e.key === ';' || e.key === ':' || code === 'Semicolon')) {
        e.preventDefault();
        setViewPrefs(p => ({ ...p, guides: !p.guides }));
        return;
      }

      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
        return;
      }
      if (mod && key === 'y') {
        e.preventDefault();
        store.redo();
        return;
      }
      if (mod && e.altKey && (key === 'c' || code === 'KeyC')) {
        e.preventDefault();
        copyStyleSelection();
        return;
      }
      if (mod && e.altKey && (key === 'v' || code === 'KeyV')) {
        e.preventDefault();
        pasteStyleSelection();
        return;
      }
      if (mod && e.altKey && (key === 'k' || code === 'KeyK')) {
        e.preventDefault();
        openComponentDialog();
        return;
      }
      if (mod && e.altKey && (key === 'n' || code === 'KeyN')) {
        e.preventDefault();
        openComment();
        return;
      }
      if (mod && e.altKey && (key === ']' || key === '[' || code === 'BracketRight' || code === 'BracketLeft')) {
        e.preventDefault();
        const front = key === ']' || code === 'BracketRight';
        store.reorder(front ? 'front' : 'back');
        return;
      }
      if (mod && (key === ']' || key === '[' || code === 'BracketRight' || code === 'BracketLeft')) {
        e.preventDefault();
        const forward = key === ']' || code === 'BracketRight';
        store.reorder(forward ? 'forward' : 'backward');
        return;
      }
      if (mod && e.shiftKey && key === 'g') {
        e.preventDefault();
        store.ungroupSelected();
        return;
      }
      if (mod && key === 'g') {
        e.preventDefault();
        if (store.selected.length >= 2) {
          store.groupSelected();
          toast('Grouped — click any layer to select the group');
        }
        return;
      }
      if (mod && key === 'd') {
        e.preventDefault();
        store.duplicateSelected();
        return;
      }
      if (mod && key === 'c') {
        e.preventDefault();
        copySelection();
        return;
      }
      if (mod && key === 'v') {
        e.preventDefault();
        pasteClipboard();
        return;
      }
      if (mod && key === 'a') {
        e.preventDefault();
        store.selectAll();
        return;
      }
      if (mod && key === 's') {
        e.preventDefault();
        try {
          saveDesign(store.design);
          setSaveState('saved');
          toast('Saved locally');
        } catch {
          toast('Could not save — storage is full', 'error');
        }
        return;
      }
      if (mod && e.shiftKey && key === '1') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('editrim:fit'));
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        store.deleteSelected();
        return;
      }
      if (e.altKey && !mod && e.key === '1') {
        e.preventDefault();
        setInspectorOpen(true);
        setInspectorTabOverride({ tab: 'layers', nonce: Date.now() });
        return;
      }
      if (mod && e.key === '\\') {
        e.preventDefault();
        setPanel(p => (p ? null : 'templates'));
        return;
      }
      if (e.key === 'Escape') {
        if (croppingId) {
          setCroppingId(null);
          return;
        }
        if (gridOpen) {
          setGridOpen(false);
          return;
        }
        store.setSelectedIds([]);
        store.setEditingId(null);
        setContextMenu(null);
        setPresentMenuOpen(false);
        return;
      }
      if (e.key === 'Enter' && store.selected.length === 1 && store.selected[0].type === 'text') {
        e.preventDefault();
        store.setEditingId(store.selected[0].id);
        return;
      }
      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      if (e.key.startsWith('Arrow')) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        if (e.key === 'ArrowLeft') store.nudge(-step, 0);
        if (e.key === 'ArrowRight') store.nudge(step, 0);
        if (e.key === 'ArrowUp') store.nudge(0, -step);
        if (e.key === 'ArrowDown') store.nudge(0, step);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [store, toast]);

  const saveNow = useCallback(() => {
    try {
      saveDesign(store.design);
      setSaveState('saved');
      return true;
    } catch {
      toast('Could not save — storage is full', 'error');
      return false;
    }
  }, [store.design, toast]);

  const present = (mode: 'standard' | 'presenter' | 'autoplay' = 'standard') => {
    saveNow();
    setPresentMenuOpen(false);
    if (mode === 'presenter') {
      navigate(`/present/${design.id}?presenter=1`);
    } else if (mode === 'autoplay') {
      navigate(`/present/${design.id}?autoplay=1`);
    } else {
      navigate(`/present/${design.id}`);
    }
  };

  const setImageAsBackground = useCallback((img?: ImageElement) => {
    const target = img ?? (store.selected.length === 1 && store.selected[0].type === 'image' ? (store.selected[0] as ImageElement) : null);
    if (!target) return;
    store.updatePage(p => ({
      ...p,
      background: { kind: 'image', src: target.src, fit: target.fit ?? 'cover', overlay: target.overlay, overlayOpacity: target.overlayOpacity },
      elements: p.elements.filter(el => el.id !== target.id),
    }));
    store.setSelectedIds([]);
    setCroppingId(null);
    toast('Image set as page background');
  }, [store, toast]);

  const detachBackgroundImage = useCallback(() => {
    const bg = store.page.background;
    if (bg.kind !== 'image') return;
    const el = createImage(bg.src, store.page, design.size);
    el.x = 0;
    el.y = 0;
    el.w = design.size.width;
    el.h = design.size.height;
    el.fit = bg.fit ?? 'cover';
    if (bg.overlay) {
      el.overlay = bg.overlay;
      el.overlayOpacity = bg.overlayOpacity ?? 0.4;
    }
    store.updatePage(p => ({
      ...p,
      background: { kind: 'solid', color: '#FFFFFF' },
      elements: [el, ...p.elements],
    }));
    store.setSelectedIds([el.id]);
    toast('Background image detached onto canvas');
  }, [store, design.size, toast]);

  const copyPageStyle = useCallback((page = store.page) => {
    void paletteFromElements(page.elements).then(palette => {
      setPageStyleClipboard({ background: structuredClone(page.background), palette });
      toast('Copied page style');
    });
  }, [store.page, toast]);

  const pastePageStyle = useCallback((page = store.page) => {
    if (!pageStyleClipboard) return;
    store.apply(d => ({
      ...d,
      pages: d.pages.map(p => p.id === page.id ? {
        ...applyPaletteToPage(p, pageStyleClipboard.palette),
        background: structuredClone(pageStyleClipboard.background),
      } : p),
    }));
    toast('Applied page style');
  }, [pageStyleClipboard, store, toast]);

  // The page under the cursor need not be the active canvas page.
  const pageActions = (i: number): MenuItems => {
    const p = design.pages[i];
    return [
      { icon: 'pencil', label: 'Rename page', run: () => setMenuDraft({
        label: 'Page name', value: p.name, save: value => store.setPageName(value, i),
      }) },
      { icon: 'plus', label: 'Add page after', run: () => store.addPage(i) },
      { icon: 'duplicate', label: 'Duplicate page', run: () => store.duplicatePage(i) },
      null,
      { icon: 'paintbrush', label: 'Copy page style', run: () => copyPageStyle(p) },
      { icon: 'clipboard', label: 'Paste page style', disabled: !pageStyleClipboard, run: () => pastePageStyle(p) },
      { icon: 'clock', label: 'Set page duration', run: () => setMenuDraft({
        label: 'Duration in seconds (1–60)', duration: true, value: String(p.duration ?? 5),
        save: value => store.apply(d => ({
          ...d, pages: d.pages.map(pg => pg.id === p.id ? { ...pg, duration: Number(value) } : pg),
        })),
      }) },
      null,
      { icon: 'chevronLeft', label: 'Move left', disabled: i === 0, run: () => store.movePage(i, i - 1) },
      { icon: 'chevronRight', label: 'Move right', disabled: i === design.pages.length - 1, run: () => store.movePage(i, i + 1) },
      { icon: p.hidden ? 'eye' : 'eyeOff', label: p.hidden ? 'Show page' : 'Hide page', run: () => store.togglePageHidden(i) },
      null,
      { icon: 'trash', label: 'Delete page', danger: true, disabled: design.pages.length === 1, run: () => store.deletePage(i) },
    ];
  };

  const pageMenu = (i: number) => actions(design.pages[i].name, () => pageActions(i));

  const copyAndResize = useCallback((w: number, h: number, name = 'Custom size') => {
    saveNow();
    const s = Math.min(w / design.size.width, h / design.size.height);
    const ox = (w - design.size.width * s) / 2;
    const oy = (h - design.size.height * s) / 2;
    const copy: Design = {
      ...structuredClone(design),
      id: uid('d'),
      title: `${design.title} (${name})`,
      size: { name, width: w, height: h },
      createdAt: Date.now(),
      updatedAt: Date.now(),
      pages: design.pages.map(p => ({
        ...p,
        id: uid('p'),
        elements: p.elements.map(el => ({
          ...el,
          id: uid(el.type),
          x: Math.round(el.x * s + ox),
          y: Math.round(el.y * s + oy),
          w: Math.max(2, Math.round(el.w * s)),
          h: Math.max(2, Math.round(el.h * s)),
          ...(el.type === 'text' ? { fontSize: Math.max(6, Math.round(el.fontSize * s)) } : {}),
        })) as El[],
      })),
    };
    saveDesign(copy);
    toast(`Created resized copy (${w}×${h})`);
    navigate(`/editor/${copy.id}`);
  }, [design, navigate, saveNow, toast]);

  const openShare = () => {
    saveNow();
    setShareOpen(true);
  };

  const selectedText = store.selected.length === 1 && store.selected[0].type === 'text' ? store.selected[0] : null;

  const openVariant = useCallback((id: string) => {
    saveNow();
    setResizeStudioOpen(false);
    if (id === design.id) return;
    navigate(`/editor/${id}`);
  }, [design.id, navigate, saveNow]);

  const applyInlineAi = useCallback((next: string, mode: 'replace' | 'insert') => {
    if (!selectedText) return;
    if (mode === 'replace') {
      store.patchElement(selectedText.id, { text: next } as Partial<El>);
      toast('Text replaced — undo with Ctrl+Z');
      return;
    }
    const copy = {
      ...structuredClone(selectedText),
      id: uid('text'),
      y: selectedText.y + selectedText.h + 20,
      text: next,
    } as El;
    store.addElements([copy]);
    toast('Added as a new text layer');
  }, [selectedText, store, toast]);

  const commands: StudioCommand[] = [
    {
      id: 'add-heading',
      label: 'Add a heading',
      hint: 'Text',
      group: 'Insert',
      icon: 'text',
      keywords: ['title', 'type', 'text', 'h1'],
      run: () => store.addElements([createText('heading', store.page, design.size, brand)]),
    },
    {
      id: 'add-subheading',
      label: 'Add a subheading',
      hint: 'Text',
      group: 'Insert',
      icon: 'text',
      keywords: ['subtitle', 'h2'],
      run: () => store.addElements([createText('subheading', store.page, design.size, brand)]),
    },
    {
      id: 'add-body',
      label: 'Add body text',
      hint: 'Text',
      group: 'Insert',
      icon: 'type',
      keywords: ['paragraph', 'copy'],
      run: () => store.addElements([createText('body', store.page, design.size, brand)]),
    },
    {
      id: 'add-checklist',
      label: 'Add a checklist',
      hint: 'Doc block',
      group: 'Insert',
      icon: 'check',
      keywords: ['list', 'todo', 'bullets', 'tasks'],
      run: () => {
        const el = createText('body', store.page, design.size, brand);
        el.name = 'Checklist';
        el.text = '• First key item\n• Second key item\n• Third key item';
        store.addElements([el]);
      },
    },
    {
      id: 'add-divider',
      label: 'Add a divider line',
      hint: 'Shape',
      group: 'Insert',
      icon: 'elements',
      keywords: ['line', 'rule', 'separator'],
      run: () => {
        const line = createShape('line', store.page, design.size, brand);
        line.w = Math.round(design.size.width * 0.65);
        line.x = Math.round((design.size.width - line.w) / 2);
        line.strokeWidth = 2;
        store.addElements([line]);
      },
    },
    {
      id: 'add-shape',
      label: 'Add a rectangle',
      hint: 'Shape',
      group: 'Insert',
      icon: 'elements',
      keywords: ['box', 'square'],
      run: () => store.addElements([createShape('rect', store.page, design.size, brand)]),
    },
    {
      id: 'add-table',
      label: 'Add a table',
      hint: 'Data',
      group: 'Insert',
      icon: 'table',
      keywords: ['grid', 'rows', 'columns', 'sheet'],
      run: () => store.addElements([createTable(3, 3, store.page, design.size, brand)]),
    },
    {
      id: 'add-chart',
      label: 'Add a column chart',
      hint: 'Data',
      group: 'Insert',
      icon: 'chart',
      keywords: ['graph', 'bar', 'pie', 'metrics'],
      run: () => store.addElements([createChart('column', store.page, design.size, brand)]),
    },
    {
      id: 'add-qr',
      label: 'Add a QR code',
      hint: 'Utility',
      group: 'Insert',
      icon: 'qr',
      keywords: ['scan', 'link', 'url'],
      run: () => store.addElements([createQr('https://editrim.vercel.app', store.page, design.size, brand)]),
    },
    {
      id: 'add-sticky',
      label: 'Add a sticky note',
      hint: 'Board',
      group: 'Insert',
      icon: 'board',
      keywords: ['note', 'postit', 'whiteboard'],
      run: () => store.addElements([createSticky('#FEF08A', store.page, design.size)]),
    },
    {
      id: 'add-page-num',
      label: 'Add page number',
      hint: 'Dynamic text',
      group: 'Insert',
      icon: 'text',
      keywords: ['slide number', 'counter'],
      run: () => {
        const el = createText('caption', store.page, design.size, brand);
        el.name = 'Page number';
        el.text = `${String(store.pageIndex + 1).padStart(2, '0')} / ${String(design.pages.length).padStart(2, '0')}`;
        el.align = 'right';
        el.w = Math.round(design.size.width * 0.14);
        el.x = Math.round(design.size.width - el.w - 48);
        el.y = Math.round(design.size.height - el.h - 36);
        store.addElements([el]);
      },
    },
    {
      id: 'add-page',
      label: 'Add a page',
      hint: 'Page',
      group: 'Insert',
      icon: 'plus',
      keywords: ['new', 'slide'],
      run: () => store.addPage(),
    },
    {
      id: 'toggle-grid',
      label: 'Open grid view',
      hint: 'Slides overview',
      group: 'View',
      icon: 'templates',
      keywords: ['slides', 'pages', 'overview', 'reorder'],
      run: () => setGridOpen(v => !v),
    },
    {
      id: 'toggle-timeline',
      label: 'Toggle element timeline',
      hint: 'Timing & transitions',
      group: 'View',
      icon: 'play',
      keywords: ['video', 'motion', 'timing', 'scenes'],
      run: () => setTimelineOpen(v => !v),
    },
    {
      id: 'toggle-notes',
      label: 'Toggle speaker notes',
      hint: 'Presentation',
      group: 'View',
      icon: 'comment',
      keywords: ['presenter', 'script', 'talking points'],
      run: () => setNotesOpen(v => !v),
    },
    {
      id: 'toggle-timer',
      label: 'Toggle countdown timer',
      hint: '05:00 widget',
      group: 'View',
      icon: 'clock',
      keywords: ['stopwatch', 'clock', 'present'],
      run: () => setTimerOpen(v => !v),
    },
    {
      id: 'show-layers',
      label: 'Show layers panel',
      hint: 'Alt+1',
      group: 'View',
      icon: 'layers',
      keywords: ['stack', 'order', 'z-index'],
      run: () => {
        setInspectorOpen(true);
        setInspectorTabOverride({ tab: 'layers', nonce: Date.now() });
      },
    },
    {
      id: 'resize',
      label: 'Resize & variants',
      hint: 'Magic resize',
      group: 'Design',
      icon: 'fit',
      keywords: ['magic', 'switch', 'format', 'instagram', 'story'],
      run: () => setResizeStudioOpen(true),
    },
    {
      id: 'bulk',
      label: 'Bulk create from CSV',
      hint: 'Data merge',
      group: 'Design',
      icon: 'sheet',
      keywords: ['csv', 'list', 'names', 'certificates'],
      run: () => setBulkOpen(true),
    },
    {
      id: 'history',
      label: 'Version history',
      hint: 'Restore a save',
      group: 'Design',
      icon: 'clock',
      keywords: ['backup', 'snapshot', 'undo'],
      run: () => setHistoryOpen(true),
    },
    {
      id: 'templates',
      label: 'Browse templates',
      group: 'Design',
      icon: 'templates',
      keywords: ['layout', 'start'],
      run: () => setPanel('templates'),
    },
    {
      id: 'brand',
      label: 'Open brand kit',
      group: 'Design',
      icon: 'brand',
      keywords: ['colors', 'fonts', 'logo'],
      run: () => setBrandOpen(true),
    },
    {
      id: 'background',
      label: 'Change background',
      group: 'Design',
      icon: 'background',
      keywords: ['color', 'gradient', 'photo'],
      run: () => setPanel('background'),
    },
    {
      id: 'ai',
      label: 'Open AI Studio',
      group: 'AI',
      icon: 'spark',
      keywords: ['generate', 'write', 'review'],
      run: () => setPanel('ai'),
    },
    {
      id: 'campaign-batch',
      label: 'Generate campaign batch',
      group: 'Share',
      icon: 'magic',
      keywords: ['resize', 'campaign', 'social', 'batch'],
      run: () => setCampaignOpen(true),
    },
    {
      id: 'present',
      label: 'Present this design',
      group: 'Share',
      icon: 'play',
      keywords: ['slideshow', 'fullscreen'],
      run: present,
    },
    {
      id: 'share',
      label: 'Share a view link',
      group: 'Share',
      icon: 'share',
      keywords: ['url', 'link', 'send'],
      run: openShare,
    },
    {
      id: 'export',
      label: 'Download',
      group: 'Share',
      icon: 'download',
      keywords: ['export', 'png', 'pdf', 'svg'],
      run: () => setExportOpen(true),
    },
    {
      id: 'theme',
      label: 'Toggle light and dark',
      group: 'Workspace',
      icon: 'moon',
      keywords: ['theme', 'appearance', 'night'],
      run: () => toggleTheme(),
    },
    {
      id: 'fit',
      label: 'Fit canvas to screen',
      group: 'Workspace',
      icon: 'fit',
      keywords: ['zoom', 'center'],
      run: () => window.dispatchEvent(new CustomEvent('editrim:fit')),
    },
    {
      id: 'design-check',
      label: 'Design Checker (contrast & margins)',
      group: 'Review',
      icon: 'check',
      keywords: ['audit', 'accessibility', 'wcag', 'contrast', 'margins', 'fix'],
      run: () => setCheckerOpen(v => !v),
    },
    {
      id: 'shortcuts',
      label: 'Keyboard shortcuts',
      group: 'Workspace',
      icon: 'help',
      keywords: ['keys', 'help'],
      run: () => setShortcutsOpen(true),
    },
    {
      id: 'toggle-rulers',
      label: 'Toggle rulers',
      group: 'Workspace',
      icon: 'custom',
      hint: 'Shift+R',
      keywords: ['ruler', 'measure', 'guides'],
      run: () => setViewPrefs(p => ({ ...p, rulers: !p.rulers })),
    },
    {
      id: 'toggle-guides',
      label: 'Toggle guides',
      group: 'Workspace',
      icon: 'custom',
      hint: 'Shift+;',
      keywords: ['guide', 'snap'],
      run: () => setViewPrefs(p => ({ ...p, guides: !p.guides })),
    },
    {
      id: 'toggle-margins',
      label: 'Toggle margins',
      group: 'Workspace',
      icon: 'custom',
      keywords: ['safe', 'margin', 'print'],
      run: () => setViewPrefs(p => ({ ...p, margins: !p.margins })),
    },
    {
      id: 'toggle-bleed',
      label: 'Toggle print bleed',
      group: 'Workspace',
      icon: 'print',
      keywords: ['bleed', 'print', 'trim'],
      run: () => setViewPrefs(p => ({ ...p, bleed: !p.bleed })),
    },
  ];

  const pageAudit = useMemo(() => auditPage(store.page, store.activePage, design.size, brand), [store.page, store.activePage, design.size, brand]);
  const issueCount = pageAudit.counts.critical + pageAudit.counts.warning;
  const issueTone = pageAudit.counts.critical > 0 ? 'critical' : issueCount > 0 ? 'warning' : 'clean';

  return (
    <div
      className={`editor ${inspectorOpen ? 'show-inspector' : ''} ${focusMode ? 'focus-mode' : ''} ${density === 'compact' ? 'density-compact' : ''}`}
      style={{ '--panel': `${panelW}px`, '--inspector': `${inspectorW}px` } as CSSProperties}
    >
      <header className="ed-topbar">
        <div className="ed-top-left">
          <Link to="/dashboard" className="ed-back" title="Back to your designs"><EditrimIcon name="arrowLeft" size={17} /></Link>
          <Link to="/" className="ed-mark" aria-label="Editrim home"><Logo size={26} wordmark={false} /></Link>
          <div className="ed-title">
            <input
              value={design.title}
              onChange={e => store.setTitle(e.target.value)}
              onFocus={e => e.currentTarget.select()}
              aria-label="Design title"
            />
            <span className={`ed-status ${saveState}`}>
              {saveState === 'saving' ? <Loader2 size={10} className="spin" /> : <EditrimIcon name="cloud" size={11} />}
              {saveState === 'saving' ? 'Saving' : saveState === 'error' ? 'Storage full' : 'Saved'}
            </span>
          </div>
        </div>

        <div className="ed-top-center">
          <GlassButtonGroup size="sm" material="clear" aria-label="History">
            <GlassButtonGroupItem onClick={store.undo} disabled={!store.canUndo} title="Undo (⌘Z)">
              <EditrimIcon name="undo" size={16} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem onClick={store.redo} disabled={!store.canRedo} title="Redo (⌘⇧Z)">
              <EditrimIcon name="redo" size={16} />
            </GlassButtonGroupItem>
          </GlassButtonGroup>
          <GlassButtonGroup size="sm" material="clear" aria-label="Canvas size">
            <GlassButtonGroupItem className="ed-size-pill" onClick={() => setResizeOpen(true)} title="Resize canvas">
              {design.size.width} × {design.size.height}
              <EditrimIcon name="fit" size={12} />
            </GlassButtonGroupItem>
            <GlassButtonGroupSeparator />
            <GlassButtonGroupItem className="ed-tool-pill" onClick={() => setResizeStudioOpen(true)} title="Resize & variants">
              <EditrimIcon name="magic" size={13} />
              <span>Resize</span>
            </GlassButtonGroupItem>
          </GlassButtonGroup>
        </div>

        <div className="ed-top-right">
          <OnboardingGuide key={workModeForDesign(design)} id={workModeForDesign(design)} />
          <div className="ed-view-wrap" data-tour="view">
            <GlassButton
              material="clear"
              size="sm"
              className="ed-view-btn"
              onClick={() => setViewMenuOpen(v => !v)}
              title="Rulers, guides, margins & bleed"
            >
              View
            </GlassButton>
            {viewMenuOpen && (
              <>
                <div className="view-popover-backdrop" onClick={() => setViewMenuOpen(false)} />
                <GlassCard blur={8} tint={0.82} className="ed-view-popover rounded-[18px]">
                  <div className="ed-view-row">
                    <span>Canvas grid</span>
                    <Switch size="sm" color="#2440F0" checked={viewPrefs.grid !== false} onChange={grid => setViewPrefs(p => ({ ...p, grid }))} label="" />
                  </div>
                  <div className="ed-view-row">
                    <span>Snap to guides <small>Hold Ctrl to bypass</small></span>
                    <Switch size="sm" color="#2440F0" checked={viewPrefs.snap !== false} onChange={snap => setViewPrefs(p => ({ ...p, snap }))} label="" />
                  </div>
                  <div className="ed-view-row">
                    <span>Rulers <small>Shift+R</small></span>
                    <Switch size="sm" color="#2440F0" checked={viewPrefs.rulers} onChange={rulers => setViewPrefs(p => ({ ...p, rulers }))} label="" />
                  </div>
                  <div className="ed-view-row">
                    <span>Guides <small>Shift+;</small></span>
                    <Switch size="sm" color="#2440F0" checked={viewPrefs.guides} onChange={guides => setViewPrefs(p => ({ ...p, guides }))} label="" />
                  </div>
                  <div className="ed-view-row">
                    <span>Show margins</span>
                    <Switch size="sm" color="#2440F0" checked={viewPrefs.margins} onChange={margins => setViewPrefs(p => ({ ...p, margins }))} label="" />
                  </div>
                  <div className="ed-view-row">
                    <span>Print bleed</span>
                    <Switch size="sm" color="#2440F0" checked={viewPrefs.bleed} onChange={bleed => setViewPrefs(p => ({ ...p, bleed }))} label="" />
                  </div>
                  {(design.guides?.x.length || design.guides?.y.length) ? (
                    <button
                      type="button"
                      className="ed-view-clear"
                      onClick={() => store.setGuides({ x: [], y: [] })}
                    >
                      Clear guides ({(design.guides?.x.length ?? 0) + (design.guides?.y.length ?? 0)})
                    </button>
                  ) : null}
                </GlassCard>
              </>
            )}
          </div>
          <GlassButtonGroup size="sm" material="clear" aria-label="Tools">
            <GlassButtonGroupItem
              className="ed-insp-toggle"
              onClick={() => setInspectorOpen(v => {
                const next = !v;
                if (isMobile && next) setPanel(null);
                return next;
              })}
              title="Design controls"
            >
              <EditrimIcon name="sliders" size={17} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem onClick={() => setCommandOpen(true)} title="Quick actions (Ctrl K)">
              <EditrimIcon name="search" size={17} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem
              className={`ed-btn-checker is-${issueTone}`}
              onClick={() => setCheckerOpen(v => !v)}
              aria-pressed={checkerOpen}
              title={issueCount > 0 ? `Design Checker: ${issueCount} issue(s) found` : 'Design Checker: Score 100'}
            >
              <EditrimIcon name="check" size={16} />
              {issueCount > 0 && <span className={`ed-checker-badge is-${issueTone}`}>{issueCount}</span>}
            </GlassButtonGroupItem>
            <GlassButtonGroupItem className="ed-btn-history" onClick={() => setHistoryOpen(true)} title="Version history">
              <EditrimIcon name="clock" size={17} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem className="ed-help" onClick={() => setShortcutsOpen(true)} title="Keyboard shortcuts">
              <EditrimIcon name="help" size={17} />
            </GlassButtonGroupItem>
          </GlassButtonGroup>
          {design.category === 'Website' && (
            <GlassButton material="clear" size="sm" className="ed-btn-preview" data-tour="preview" onClick={() => setSitePreviewOpen(true)} icon={<EditrimIcon name="website" size={14} />} iconPosition="start">
              <span>Preview site</span>
            </GlassButton>
          )}
          <div className="ed-present-wrap" data-tour="present">
            <GlassButton
              material="clear"
              size="sm"
              className="ed-btn-present"
              onClick={() => setPresentMenuOpen(v => !v)}
              icon={<EditrimIcon name="play" size={14} />}
              iconPosition="start"
              aria-expanded={presentMenuOpen}
            >
              <span>Present</span>
            </GlassButton>
            {presentMenuOpen && (
              <>
                <div className="view-popover-backdrop" onClick={() => setPresentMenuOpen(false)} />
                <GlassCard blur={8} tint={0.84} className="ed-present-popover rounded-[18px]">
                  <button type="button" onClick={() => present('standard')}>
                    <EditrimIcon name="play" size={14} />
                    <div><strong>Full screen</strong><small>Present at your own pace</small></div>
                  </button>
                  <button type="button" onClick={() => present('presenter')}>
                    <EditrimIcon name="present" size={14} />
                    <div><strong>Presenter view</strong><small>Notes, next slide &amp; live timer</small></div>
                  </button>
                  <button type="button" onClick={() => present('autoplay')}>
                    <EditrimIcon name="clock" size={14} />
                    <div><strong>Autoplay</strong><small>Advance slides automatically</small></div>
                  </button>
                </GlassCard>
              </>
            )}
          </div>
          <GlassButton material="clear" size="sm" className="ed-btn-share" onClick={openShare} icon={<EditrimIcon name="share" size={14} />} iconPosition="start">
            <span>Share</span>
          </GlassButton>
          <GlassButton
            material="tinted"
            size="sm"
            className="ed-download bg-[#2440F0] text-white dark:bg-[#5B7CFF]"
            data-tour="download"
            onClick={() => setExportOpen(true)}
            icon={<EditrimIcon name="download" size={14} />}
            iconPosition="start"
          >
            <span>Download</span>
          </GlassButton>
        </div>
      </header>

      <div className="ed-body">
        <nav className="ed-rail" aria-label="Editor panels" data-tour="tools">
          <GlassCard
            material="clear"
            role="group"
            aria-label="Editor panels"
            className={`ed-rail-group w-full inline-flex shrink-0 ${isMobile ? 'flex-row items-center rounded-full' : 'flex-col items-stretch rounded-[20px]'} p-1 font-semibold whitespace-nowrap select-none`}
          >
            {TABS.map(t => (
              <button
                key={t.id}
                type="button"
                className={`ed-rail-item ${panel === t.id ? 'active is-active-glass' : ''}`}
                onClick={() => {
                  const next = panel === t.id ? null : t.id;
                  setPanel(next);
                  if (isMobile && next) setInspectorOpen(false);
                }}
                title={t.label}
              >
                <EditrimIcon name={t.icon} size={18} />
                <span>{t.label}</span>
              </button>
            ))}
          </GlassCard>
          <div className="ed-rail-bottom">
            <GlassButton
              material="clear"
              size="sm"
              className="ed-rail-help-btn w-full flex-col !h-auto !py-2 !px-1 !gap-1 rounded-xl"
              onClick={() => setShortcutsOpen(true)}
              title="Shortcuts"
            >
              <EditrimIcon name="help" size={18} />
              <span>Help</span>
            </GlassButton>
          </div>
        </nav>

        {panel && (
          <>
            <LeftPanel
              tab={panel}
              store={store}
              brand={brand}
              aiFocus={aiFocus}
              drawSettings={drawSettings}
              onDrawSettingsChange={setDrawSettings}
              onClose={() => setPanel(null)}
              onOpenBrand={() => setBrandOpen(true)}
            />
            <div
              className="ed-resizer ed-resizer-left"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize left panel"
              title="Drag to resize sidebar (double-click to reset)"
              onPointerDown={e => startSidebarResize('left', e)}
              onDoubleClick={() => setPanelW(300)}
            />
          </>
        )}

        <main className="ed-canvas-area" data-tour="canvas">
          <Canvas
            design={design}
            page={store.page}
            selectedIds={store.selectedIds}
            setSelectedIds={store.setSelectedIds}
            editingId={store.editingId}
            setEditingId={store.setEditingId}
            updateElements={store.updateElements}
            pushHistory={store.pushHistory}
            comments={design.comments ?? []}
            drawMode={panel === 'draw'}
            drawSettings={drawSettings}
            viewPrefs={viewPrefs}
            onSetGuides={store.setGuides}
            onAddElements={store.addElements}
            onRemoveElement={elId => store.updatePage(p => ({ ...p, elements: p.elements.filter(e => e.id !== elId) }))}
            onDropAsset={async file => addAsset(file.name, await compressImage(file))}
            onElementContextMenu={openElementMenu}
            onCanvasContextMenu={openCanvasMenu}
            onCommentClick={openCommentThread}
            onOpenShortcuts={() => setShortcutsOpen(true)}
            onTransformingChange={setCanvasTransforming}
            croppingId={croppingId}
            setCroppingId={setCroppingId}
            onCloneForDrag={store.cloneForDrag}
            previewTime={previewTime}
            onOpenCommand={() => setCommandOpen(true)}
          />
          <SpeakerNotesDrawer open={notesOpen} onClose={() => setNotesOpen(false)} store={store} />
          <CountdownTimerWidget open={timerOpen} onClose={() => setTimerOpen(false)} />
          <DesignCheckerDrawer open={checkerOpen} onClose={() => setCheckerOpen(false)} store={store} brand={brand} />
          <PageGridView open={gridOpen} onClose={() => setGridOpen(false)} store={store} pageActions={pageActions} />
          {timelineOpen ? (
            <EditorTimeline
              pageActions={pageActions}
              store={store}
              previewTime={previewTime}
              setPreviewTime={setPreviewTime}
              onClose={() => setTimelineOpen(false)}
              onOpenGrid={() => setGridOpen(true)}
              onToggleNotes={() => setNotesOpen(v => !v)}
              onToggleTimer={() => setTimerOpen(v => !v)}
            />
          ) : (
          <div className="page-strip" data-tour="pages" onPointerDown={e => e.stopPropagation()}>
            <div className="page-strip-scroll">
              {design.pages.map((p, i) => (
                <div {...pageMenu(i)} className={`page-item ${i === store.activePage ? 'active' : ''} ${p.hidden ? 'is-hidden-page' : ''}`} key={p.id}>
                  <button
                    className="page-thumb"
                    onClick={() => store.setActivePage(i)}
                    title={p.hidden ? `${p.name} (hidden in present)` : p.name}
                    style={{ width: Math.max(30, Math.round(58 * (design.size.width / design.size.height))) }}
                  >
                    <PagePreview page={p} size={design.size} />
                  </button>
                  <span className="page-num">{i + 1}</span>
                  <button className="page-menu-btn" onClick={pageMenu(i).onContextMenu} aria-label={`Page ${i + 1} options`} aria-haspopup="menu">
                    <span /><span /><span />
                  </button>
                </div>
              ))}
              <GlassButtonGroup size="sm" material="clear" aria-label="Page actions">
                <GlassButtonGroupItem onClick={() => store.addPage()} title="Add page">
                  <EditrimIcon name="plus" size={16} /><span>Add page</span>
                </GlassButtonGroupItem>
                <GlassButtonGroupSeparator />
                <GlassButtonGroupItem onClick={() => setBulkOpen(true)} title="Bulk create pages from a CSV">
                  <EditrimIcon name="sheet" size={15} /><span>Bulk create</span>
                </GlassButtonGroupItem>
              </GlassButtonGroup>
            </div>
            <GlassButtonGroup size="sm" material="clear" className="page-strip-tools">
              <GlassButtonGroupItem className={`page-tool-item ${notesOpen ? 'is-on' : ''}`} aria-pressed={notesOpen} onClick={() => setNotesOpen(v => !v)} title="Speaker notes">
                <EditrimIcon name="comment" size={13} /><span>Notes</span>
              </GlassButtonGroupItem>
              <GlassButtonGroupItem className={`page-tool-item ${timerOpen ? 'is-on' : ''}`} aria-pressed={timerOpen} onClick={() => setTimerOpen(v => !v)} title="Presentation timer">
                <EditrimIcon name="clock" size={13} /><span>Timer</span>
              </GlassButtonGroupItem>
              <GlassButtonGroupItem className="page-tool-item" onClick={() => setTimelineOpen(true)} title="Show multi-track element timeline">
                <EditrimIcon name="play" size={13} /><span>Timeline</span>
              </GlassButtonGroupItem>
              <GlassButtonGroupItem className="page-tool-item" onClick={() => setGridOpen(true)} title="Grid view">
                <EditrimIcon name="templates" size={13} /><span>Grid</span>
              </GlassButtonGroupItem>
            </GlassButtonGroup>
            <div className="page-strip-info">
              <span>Page {store.activePage + 1} of {design.pages.length}</span>
              <span>{timeAgo(design.createdAt).startsWith('just') ? 'Created today' : `Created ${timeAgo(design.createdAt)}`}</span>
            </div>
          </div>
          )}
        </main>

        <div
          className="ed-resizer ed-resizer-right"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize inspector"
          title="Drag to resize inspector (double-click to reset)"
          onPointerDown={e => startSidebarResize('right', e)}
          onDoubleClick={() => setInspectorW(272)}
        />

        <Inspector
          onLayerMenu={(point, el) => openElementMenu(point, el, true)}
          store={store}
          brand={brand}
          tabOverride={inspectorTabOverride}
          onEditText={() => selectedText && store.setEditingId(selectedText.id)}
          onCropImage={id => setCroppingId(id)}
          onSetImageAsBg={img => setImageAsBackground(img)}
          onOpenBackground={() => setPanel('background')}
          onOpenResize={() => setResizeOpen(true)}
          onOpenBrand={() => setBrandOpen(true)}
          onClose={() => setInspectorOpen(false)}
        />
      </div>

      <ExportModal open={exportOpen} onClose={() => setExportOpen(false)} design={design} pageIndex={store.activePage} />
      <ShareModal open={shareOpen} onClose={() => setShareOpen(false)} design={design} onPreviewSite={() => { setShareOpen(false); setSitePreviewOpen(true); }} />
      <WebsitePreviewModal open={sitePreviewOpen} onClose={() => setSitePreviewOpen(false)} design={design} />
      <ResizeModal
        open={resizeOpen}
        onClose={() => setResizeOpen(false)}
        design={design}
        onResize={(w, h, name) => { store.resizeDesign(w, h, name); setPanel(null); toast('Canvas resized — content scaled to fit'); }}
        onCopyAndResize={(w, h, name) => copyAndResize(w, h, name)}
        onOpenCampaign={() => { setResizeOpen(false); setCampaignOpen(true); }}
      />
      <CampaignModal
        open={campaignOpen}
        onClose={() => setCampaignOpen(false)}
        sourceDesign={design}
      />
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <ResizeStudio
        open={resizeStudioOpen}
        onClose={() => setResizeStudioOpen(false)}
        design={design}
        onOpenVariant={openVariant}
      />
      <HistoryDrawer
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        design={design}
        onRestore={next => {
          store.restoreDesign(next);
          setHistoryOpen(false);
          toast('Version restored — undo with Ctrl+Z');
        }}
      />
      <BulkCreateModal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        page={store.page}
        size={design.size}
        onGenerate={pages => {
          store.addPages(pages);
          setBulkOpen(false);
          toast(`${pages.length} ${pages.length === 1 ? 'page' : 'pages'} added`);
        }}
      />
      <CommandBar open={commandOpen} onClose={() => setCommandOpen(false)} commands={commands} />
      <SelectionToolbar
        store={store}
        transforming={canvasTransforming}
        croppingId={croppingId}
        onEditText={() => selectedText && store.setEditingId(selectedText.id)}
        onCropImage={id => setCroppingId(id)}
        onSetImageAsBg={img => setImageAsBackground(img)}
        onShowTiming={() => setTimelineOpen(true)}
      />
      {selectedText && !store.editingId && !canvasTransforming && (
        <InlineAiBar text={selectedText} brandVoice={brand.voice} onApply={applyInlineAi} />
      )}
      {contextMenu && (
        <CanvasContextMenu
          menu={contextMenu}
          onClose={() => setContextMenu(null)}
          store={store}
          hasClipboard={clipboardHas}
          styleLabel={styleClipboard && store.selected.some(el => el.type === styleClipboard.type && !el.locked) ? styleClipboard.label : null}
          onCopy={copySelection}
          onPaste={pasteClipboard}
          onCopyStyle={copyStyleSelection}
          onPasteStyle={pasteStyleSelection}
          onRename={el => setMenuDraft({
            label: 'Layer name', value: el.name, save: value => store.patchElement(el.id, { name: value }),
          })}
          onCreateComponent={openComponentDialog}
          onComment={() => {
            if (contextMenu.kind === 'page') openComment(undefined, contextMenu.pagePoint);
            else openComment(contextMenu.elementId);
          }}
          onApplyColors={applyColorsToSelection}
          onDownloadSelection={downloadSelection}
          onMagicWrite={() => focusAi('write')}
          onTranslate={() => focusAi('translate')}
          onOpenBackground={() => setPanel('background')}
          onResize={() => setResizeOpen(true)}
          onAddPage={() => store.addPage()}
          onDuplicatePage={() => store.duplicatePage()}
          onFit={() => window.dispatchEvent(new CustomEvent('editrim:fit'))}
          onConnect={() => {
            if (store.selected.length === 2) {
              store.addElements([createConnector(store.selected[0], store.selected[1], 'elbow', brand)]);
            }
          }}
          onShowLayers={() => {
            setInspectorOpen(true);
            setInspectorTabOverride({ tab: 'layers', nonce: Date.now() });
          }}
          onShowTiming={() => setTimelineOpen(true)}
          onSetImageAsBg={() => setImageAsBackground()}
          onDetachBgImage={detachBackgroundImage}
          onTogglePageHidden={() => {
            store.togglePageHidden();
            toast(store.page.hidden ? 'Page shown in present' : 'Page hidden from present');
          }}
          onCopyPageStyle={copyPageStyle}
          onPastePageStyle={pastePageStyle}
          hasPageStyle={Boolean(pageStyleClipboard)}
          onToggleGuides={() => setViewPrefs(p => ({ ...p, guides: !p.guides }))}
          onEditAsVideo={() => setTimelineOpen(true)}
        />
      )}

      {menuDraft && (
        <Modal open onClose={() => setMenuDraft(null)} title={menuDraft.label} width={400}
          footer={
            <>
              <GlassButton material="clear" size="sm" onClick={() => setMenuDraft(null)}>Cancel</GlassButton>
              <GlassButton material="tinted" size="sm" className="bg-[#2440F0] text-white"
                type="submit" form="menu-value" disabled={!menuDraft.value.trim()}>Apply</GlassButton>
            </>
          }
        >
          <form id="menu-value" onSubmit={e => {
            e.preventDefault();
            if (!menuDraft.value.trim()) return;
            menuDraft.save(menuDraft.value.trim());
            setMenuDraft(null);
          }}>
            <input className="input" aria-label={menuDraft.label} required value={menuDraft.value}
              {...(menuDraft.duration ? { type: 'number', min: 1, max: 60, step: 0.1 } : { type: 'text' })}
              onFocus={e => e.currentTarget.select()}
              onChange={e => setMenuDraft({ ...menuDraft, value: e.target.value })} />
          </form>
        </Modal>
      )}

      <Modal
        open={Boolean(componentDraft)}
        onClose={() => setComponentDraft(null)}
        title="Create component"
        subtitle="Save this selection as a reusable asset. Insert it from Elements in any design."
        width={480}
        footer={
          <>
            <GlassButton material="clear" size="sm" onClick={() => setComponentDraft(null)}>Cancel</GlassButton>
            <GlassButton material="tinted" size="sm" className="bg-[#2440F0] text-white" onClick={saveComponentDraft} disabled={!componentDraft?.name.trim()}>Save component</GlassButton>
          </>
        }
      >
        <div className="field">
          <label className="field-label" htmlFor="component-name">Component name</label>
          <input
            id="component-name"
            className="input"
            value={componentDraft?.name ?? ''}
            onChange={e => setComponentDraft(d => d ? { ...d, name: e.target.value } : d)}
            onFocus={e => e.currentTarget.select()}
            onKeyDown={e => { if (e.key === 'Enter') saveComponentDraft(); }}
            autoFocus
          />
        </div>
        {componentDraft && (
          <div className="component-draft-meta">
            <EditrimIcon name="elements" size={15} />
            <span>{componentDraft.elements.length} layers · {componentDraft.width} × {componentDraft.height} px · stored locally</span>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(commentTarget)}
        onClose={() => setCommentTarget(null)}
        title="Comments"
        subtitle={
          commentTarget
            ? commentTarget.elementId
              ? design.pages.find(p => p.id === commentTarget.pageId)?.elements.find(el => el.id === commentTarget.elementId)?.name || 'Selected layer'
              : design.pages.find(p => p.id === commentTarget.pageId)?.name || 'This page'
            : ''
        }
        width={560}
        footer={
          <>
            <GlassButton material="clear" size="sm" onClick={() => setCommentTarget(null)}>Close</GlassButton>
            <GlassButton material="tinted" size="sm" className="bg-[#2440F0] text-white" onClick={postComment} disabled={!commentText.trim()}>Post comment</GlassButton>
          </>
        }
      >
        <div className="comment-thread">
          {commentTarget && (design.comments ?? [])
            .filter(c => c.pageId === commentTarget.pageId && (commentTarget.elementId ? c.elementId === commentTarget.elementId : !c.elementId))
            .sort((a, b) => a.createdAt - b.createdAt)
            .map(c => (
              <div className={`comment-item ${c.resolved ? 'is-resolved' : ''}`} key={c.id}>
                <div className="comment-avatar">{c.author.slice(0, 1).toUpperCase()}</div>
                <div className="comment-body">
                  <div className="comment-meta">
                    <strong>{c.author}</strong>
                    <span>{timeAgo(c.createdAt)}</span>
                    {c.resolved && <span className="comment-resolved">Resolved</span>}
                  </div>
                  <p>{c.text}</p>
                  <div className="comment-actions">
                    <button onClick={() => store.updateComment(c.id, { resolved: !c.resolved })}>
                      <EditrimIcon name="check" size={12} /> {c.resolved ? 'Reopen' : 'Resolve'}
                    </button>
                    <button className="danger" onClick={() => store.removeComment(c.id)}><EditrimIcon name="trash" size={12} /> Delete</button>
                  </div>
                </div>
              </div>
            ))}
          {commentTarget && !(design.comments ?? []).some(c => c.pageId === commentTarget.pageId && (commentTarget.elementId ? c.elementId === commentTarget.elementId : !c.elementId)) && (
            <div className="comment-empty">
              <EditrimIcon name="comment" size={20} />
              <strong>No comments yet.</strong>
              <p>Leave a note for yourself or whoever opens this file next.</p>
            </div>
          )}
        </div>
        <label className="field">
          <span className="field-label">New comment</span>
          <textarea
            className="input comment-input"
            value={commentText}
            onChange={e => setCommentText(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) postComment(); }}
            placeholder="What should change, and why?"
            rows={3}
          />
        </label>
      </Modal>

      <BrandKitModal
        open={brandOpen}
        onClose={() => setBrandOpen(false)}
        onSaved={() => { setBrand(getBrand()); toast('Brand kit updated'); }}
      />
    </div>
  );
}
