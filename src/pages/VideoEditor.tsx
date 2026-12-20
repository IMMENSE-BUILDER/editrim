import { OnboardingGuide } from '../components/OnboardingGuide';
import { useContextActions, type MenuAction, type MenuItems } from '../components/ContextActions';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator } from '@/components/liquid-glass';
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider';
import { Logo } from '../components/Brand';
import { EditrimIcon, type EditrimIconName } from '../components/EditrimIcon';
import { useToast } from '../components/Toast';
import { useSurface } from '../hooks/useSurface';
import { FONTS } from '../lib/fonts';
import { buildVideoAsset } from '../lib/video/media';
import {
  activeClips,
  assetKindFromMime,
  clipColor,
  clipEnd,
  createTextClip,
  DEFAULT_FILTERS,
  DEFAULT_TEXT,
  formatTimecode,
  newVideoProject,
  projectDuration,
  sanitizeVideoFilename,
  VIDEO_ASPECTS,
  type ClipFilters,
  type ClipTransitionKind,
  type TextOverlayStyle,
  type VideoAsset,
  type VideoClip,
  type VideoClipKind,
  type VideoProject,
  type VideoTrack,
} from '../lib/video/types';
import {
  decodeAudioBeats,
  formatSrt,
  formatVtt,
  parseSrtOrVtt,
  type BeatDetectionResult,
} from '../lib/video/audioAnalysis';
import { renderVideoFrame, type MediaElementMap } from '../lib/video/render';
import { createVideoProject, loadVideoProject, saveMediaBlob, saveVideoProject } from '../lib/video/storage';
import { clamp, downloadBlob, uid } from '../lib/utils';

type DragMode = 'move' | 'trim-left' | 'trim-right';
type DragState = {
  clipId: string;
  mode: DragMode;
  startX: number;
  origStart: number;
  origDuration: number;
  origInPoint: number;
};
type DragPreview = { start: number; duration: number; inPoint: number };
type OverlayDrag = {
  clipId: string;
  startX: number;
  startY: number;
  origX: number;
  origY: number;
  rect: { left: number; top: number; width: number; height: number };
};
type SaveState = 'saved' | 'saving' | 'error';
type AudioGraph = {
  ctx: AudioContext;
  monitor: GainNode;
  capture: GainNode;
  destination: MediaStreamAudioDestinationNode;
};

const TRACK_ICONS: Record<VideoTrack['kind'], EditrimIconName> = {
  video: 'film',
  overlay: 'layers',
  audio: 'music',
};

const KIND_ICONS: Record<VideoClipKind, EditrimIconName> = {
  video: 'film',
  image: 'image',
  text: 'text',
  audio: 'music',
};

function sourceDuration(project: VideoProject, clip: VideoClip): number {
  const asset = project.assets.find(item => item.id === clip.assetId);
  if (!asset) return clip.kind === 'video' || clip.kind === 'audio' ? 0 : 600;
  if (clip.kind === 'audio' || clip.kind === 'video') return Math.max(0.2, asset.duration || 5);
  return 600;
}

function resolveTrackStart(project: VideoProject, clip: VideoClip, desired: number, duration: number): number {
  const others = project.clips
    .filter(item => item.trackId === clip.trackId && item.id !== clip.id)
    .sort((a, b) => a.start - b.start);
  let start = Math.max(0, desired);
  for (let pass = 0; pass < 10; pass += 1) {
    const hit = others.find(item => start < clipEnd(item) && start + duration > item.start);
    if (!hit) break;
    const before = hit.start - duration;
    const after = clipEnd(hit);
    const choices = [before, after].filter(value => value >= 0);
    if (!choices.length) {
      start = after;
    } else {
      start = choices.reduce((best, value) => (Math.abs(value - desired) < Math.abs(best - desired) ? value : best), choices[0]);
    }
  }
  return Math.max(0, start);
}

function findFreeStart(project: VideoProject, trackId: VideoTrack['id'], desired: number, duration: number): number {
  const others = project.clips.filter(item => item.trackId === trackId).sort((a, b) => a.start - b.start);
  let start = Math.max(0, desired);
  others.forEach(item => {
    if (start + duration > item.start && start < clipEnd(item)) start = clipEnd(item);
  });
  return start;
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="vd-field">
      <span className="vd-field-label">{label}{hint && <small>{hint}</small>}</span>
      {children}
    </label>
  );
}

function RangeField({
  label,
  value,
  min,
  max,
  step,
  suffix,
  onChange,
  onBegin,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix: string;
  onChange: (value: number) => void;
  onBegin?: () => void;
}) {
  return (
    <div className="vd-range">
      <span>{label}<b>{Math.round(value * 100) / 100}{suffix}</b></span>
      <div className="vd-glass-slider" onPointerDown={onBegin}>
        <RangeSlider
          label=""
          showValue={false}
          size="sm"
          theme="dark"
          color="#D8F55A"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={onChange}
        />
      </div>
    </div>
  );
}

function IconButton({
  icon,
  label,
  onClick,
  active,
  disabled,
  className = '',
}: {
  icon: EditrimIconName;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`vd-icon-btn ${active ? 'is-active' : ''} ${className}`}
      onClick={onClick}
      title={label}
      aria-label={label}
      disabled={disabled}
    >
      <EditrimIcon name={icon} size={16} />
    </button>
  );
}

export default function VideoEditor() {
  useSurface('neutral');
  const { toast } = useToast();
  const { id: projectId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [project, setProject] = useState<VideoProject>(() => newVideoProject());
  const projectRef = useRef(project);
  const [ready, setReady] = useState(false);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const selectedClipRef = useRef<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const currentTimeRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const playingRef = useRef(false);
  const [loop, setLoop] = useState(false);
  const loopRef = useRef(false);
  const [zoom, setZoom] = useState(74);
  const zoomRef = useRef(74);
  const [snap, setSnap] = useState(true);
  const snapRef = useRef(true);
  const [masterVolume, setMasterVolume] = useState(0.85);
  const masterVolumeRef = useRef(0.85);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null);
  const dragPreviewRef = useRef<DragPreview | null>(null);
  const [overlayDrag, setOverlayDrag] = useState<OverlayDrag | null>(null);
  const overlaySnapshotRef = useRef<VideoProject | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const exportingRef = useRef(false);
  const exportCancelRef = useRef(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [libraryTab, setLibraryTab] = useState<'media' | 'captions'>('media');
  const [beatInfo, setBeatInfo] = useState<BeatDetectionResult | null>(null);
  const beatInfoRef = useRef<BeatDetectionResult | null>(null);
  const [beatSnap, setBeatSnap] = useState(true);
  const beatSnapRef = useRef(true);
  const [captionScript, setCaptionScript] = useState('');
  const [recordingVo, setRecordingVo] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const subtitleInputRef = useRef<HTMLInputElement>(null);
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
  const pastRef = useRef<VideoProject[]>([]);
  const futureRef = useRef<VideoProject[]>([]);
  const lastGroupRef = useRef<string | null>(null);
  const lastGroupTimeRef = useRef(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const timelineContentRef = useRef<HTMLDivElement>(null);
  const timelineScrollRef = useRef<HTMLDivElement>(null);
  const mediaRefs = useRef<MediaElementMap>(new Map());
  const containerRef = useRef<HTMLDivElement>(null);
  const drawRafRef = useRef<number | null>(null);
  const audioGraphRef = useRef<AudioGraph | null>(null);
  const sourceIdsRef = useRef<Set<string>>(new Set());

  const duration = useMemo(() => projectDuration(project), [project]);
  const selectedClip = project.clips.find(clip => clip.id === selectedClipId) ?? null;
  const selectedFilters = selectedClip ? { ...DEFAULT_FILTERS, ...(selectedClip.filters ?? {}) } : DEFAULT_FILTERS;
  const contentDuration = Math.max(30, duration + 8);
  const contentWidth = Math.max(900, contentDuration * zoom);
  const clipCount = project.clips.length;

  useEffect(() => { projectRef.current = project; }, [project]);
  useEffect(() => { currentTimeRef.current = currentTime; }, [currentTime]);
  useEffect(() => { playingRef.current = playing; }, [playing]);
  useEffect(() => { loopRef.current = loop; }, [loop]);
  useEffect(() => { zoomRef.current = zoom; }, [zoom]);
  useEffect(() => { snapRef.current = snap; }, [snap]);
  useEffect(() => { masterVolumeRef.current = masterVolume; }, [masterVolume]);
  useEffect(() => { selectedClipRef.current = selectedClipId; }, [selectedClipId]);
  useEffect(() => { exportingRef.current = exporting; }, [exporting]);

  const syncHistoryState = useCallback(() => {
    setHistoryState({ canUndo: pastRef.current.length > 0, canRedo: futureRef.current.length > 0 });
  }, []);

  const setProjectDirect = useCallback((next: VideoProject) => {
    projectRef.current = next;
    setProject(next);
    requestAnimationFrame(() => setSaveState('saving'));
  }, []);

  const commit = useCallback((mutator: VideoProject | ((current: VideoProject) => VideoProject), groupKey?: string) => {
    const previous = projectRef.current;
    const next = typeof mutator === 'function' ? mutator(previous) : mutator;
    if (next === previous) return;
    const now = Date.now();
    const newGroup = !groupKey || groupKey !== lastGroupRef.current || now - lastGroupTimeRef.current > 850;
    if (newGroup) {
      pastRef.current.push(previous);
      if (pastRef.current.length > 80) pastRef.current.shift();
      futureRef.current = [];
    }
    lastGroupRef.current = groupKey ?? null;
    lastGroupTimeRef.current = now;
    projectRef.current = next;
    setProject(next);
    syncHistoryState();
  }, [syncHistoryState]);

  const undo = useCallback(() => {
    const previous = pastRef.current.pop();
    if (!previous) return;
    futureRef.current.push(projectRef.current);
    projectRef.current = previous;
    setProject(previous);
    lastGroupRef.current = null;
    syncHistoryState();
  }, [syncHistoryState]);

  const redo = useCallback(() => {
    const next = futureRef.current.pop();
    if (!next) return;
    pastRef.current.push(projectRef.current);
    projectRef.current = next;
    setProject(next);
    lastGroupRef.current = null;
    syncHistoryState();
  }, [syncHistoryState]);

  const requestDraw = useCallback(() => {
    if (drawRafRef.current !== null) return;
    drawRafRef.current = requestAnimationFrame(() => {
      drawRafRef.current = null;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      renderVideoFrame(ctx, projectRef.current, currentTimeRef.current, mediaRefs.current, {
        showGuides: true,
        selectedClipId: selectedClipRef.current,
        animateText: playingRef.current,
      });
    });
  }, []);

  const syncMedia = useCallback((time: number, shouldPlay: boolean) => {
    const current = projectRef.current;
    const activeIds = new Set<string>();
    const activate = (clip: VideoClip, track: VideoTrack) => {
      if (clip.kind === 'text' || clip.kind === 'image' || !clip.assetId) return;
      const asset = current.assets.find(item => item.id === clip.assetId);
      const el = mediaRefs.current.get(clip.assetId);
      if (!asset || !el || !(el instanceof HTMLMediaElement)) return;
      activeIds.add(clip.assetId);
      const fadeIn = clip.fadeIn > 0 ? Math.min(1, (time - clip.start) / clip.fadeIn) : 1;
      const fadeOut = clip.fadeOut > 0 ? Math.min(1, (clipEnd(clip) - time) / clip.fadeOut) : 1;
      const volume = clamp(clip.volume * track.volume * masterVolumeRef.current * Math.max(0, Math.min(fadeIn, fadeOut)), 0, 1);
      const speed = clip.speed || 1;
      const target = Math.max(0, Math.min(asset.duration || clip.duration, clip.inPoint + (time - clip.start) * speed));
      el.playbackRate = clamp(speed, 0.25, 4);
      el.volume = volume;
      if (el.readyState >= 1 && (el.paused || Math.abs(el.currentTime - target) > 0.22)) {
        el.currentTime = target;
      }
      if (shouldPlay) {
        if (el.paused) el.play().catch(() => {});
      } else {
        el.pause();
      }
    };

    const videoTrack = current.tracks.find(track => track.id === 'video');
    const audioTrack = current.tracks.find(track => track.id === 'audio');
    if (videoTrack && !videoTrack.hidden) {
      activeClips(current, 'video', time).forEach(clip => activate(clip, videoTrack));
    }
    if (audioTrack && !audioTrack.hidden) {
      activeClips(current, 'audio', time).forEach(clip => activate(clip, audioTrack));
    }
    mediaRefs.current.forEach((el, id) => {
      if (activeIds.has(id) || !(el instanceof HTMLMediaElement)) return;
      el.pause();
    });
  }, []);

  const requestDrawAndSync = useCallback((time: number, shouldPlay: boolean) => {
    syncMedia(time, shouldPlay);
    requestDraw();
  }, [requestDraw, syncMedia]);

  const seekTo = useCallback((time: number) => {
    const nextTime = clamp(time, 0, Math.max(projectDuration(projectRef.current), 0));
    currentTimeRef.current = nextTime;
    setCurrentTime(nextTime);
    requestDrawAndSync(nextTime, false);
  }, [requestDrawAndSync]);

  const togglePlay = useCallback(() => {
    if (exportingRef.current) return;
    if (playingRef.current) {
      playingRef.current = false;
      setPlaying(false);
      syncMedia(currentTimeRef.current, false);
      return;
    }
    const projectDurationValue = projectDuration(projectRef.current);
    if (projectDurationValue <= 0) {
      toast('Add a clip first');
      return;
    }
    audioGraphRef.current?.ctx.resume().catch(() => {});
    if (currentTimeRef.current >= projectDurationValue - 0.02) {
      currentTimeRef.current = 0;
      setCurrentTime(0);
    }
    playingRef.current = true;
    setPlaying(true);
  }, [syncMedia, toast]);

  useEffect(() => {
    if (!playing) {
      syncMedia(currentTimeRef.current, false);
      return;
    }
    let raf = 0;
    let anchorWall = performance.now();
    let anchorTime = currentTimeRef.current;
    let lastUi = 0;
    const tick = (now: number) => {
      const total = projectDuration(projectRef.current);
      let next = anchorTime + (now - anchorWall) / 1000;
      if (next >= total) {
        if (loopRef.current) {
          anchorWall = now;
          anchorTime = 0;
          next = 0;
        } else {
          currentTimeRef.current = total;
          setCurrentTime(total);
          setPlaying(false);
          playingRef.current = false;
          syncMedia(total, false);
          requestDraw();
          return;
        }
      }
      currentTimeRef.current = next;
      if (now - lastUi > 33) {
        lastUi = now;
        setCurrentTime(next);
      }
      syncMedia(next, true);
      requestDraw();
      raf = requestAnimationFrame(tick);
    };
    syncMedia(anchorTime, true);
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, requestDraw, syncMedia]);

  useEffect(() => { requestDraw(); }, [project, currentTime, selectedClipId, requestDraw]);

  useEffect(() => {
    if (!playing) return;
    const scroll = timelineScrollRef.current;
    if (!scroll) return;
    const x = currentTimeRef.current * zoomRef.current;
    if (x > scroll.scrollLeft + scroll.clientWidth - 90 || x < scroll.scrollLeft + 20) {
      scroll.scrollLeft = Math.max(0, x - scroll.clientWidth * 0.34);
    }
  }, [currentTime, playing]);

  useEffect(() => {
    if (!ready) return;
    setSaveState('saving');
    const timer = window.setTimeout(() => {
      const saved = saveVideoProject(projectRef.current);
      setSaveState(saved ? 'saved' : 'error');
      if (!saved) toast('Could not save');
    }, 450);
    return () => window.clearTimeout(timer);
  }, [project, ready, toast]);

  useEffect(() => {
    let cancelled = false;
    if (!projectId) {
      navigate('/videos', { replace: true });
      return () => { cancelled = true; };
    }
    setReady(false);
    loadVideoProject(projectId).then(loaded => {
      if (cancelled) return;
      if (!loaded) {
        toast('Project not found');
        navigate('/videos', { replace: true });
        return;
      }
      projectRef.current = loaded;
      setProject(loaded);
      pastRef.current = [];
      futureRef.current = [];
      selectedClipRef.current = null;
      setSelectedClipId(null);
      currentTimeRef.current = 0;
      setCurrentTime(0);
      playingRef.current = false;
      setPlaying(false);
      setSaveState('saved');
      syncHistoryState();
      setReady(true);
      if (loaded.assets.some(asset => asset.missing)) toast('Some media is missing');
    });
    return () => { cancelled = true; };
  }, [projectId, navigate, syncHistoryState, toast]);

  useEffect(() => {
    const onBeforeUnload = () => { saveVideoProject(projectRef.current); };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  useEffect(() => {
    if (!overlayDrag) return;
    const move = (event: PointerEvent) => {
      const dx = (event.clientX - overlayDrag.startX) / overlayDrag.rect.width;
      const dy = (event.clientY - overlayDrag.startY) / overlayDrag.rect.height;
      setProjectDirect({
        ...projectRef.current,
        clips: projectRef.current.clips.map(clip => clip.id === overlayDrag.clipId
          ? { ...clip, x: clamp(overlayDrag.origX + dx, -0.1, 1.1), y: clamp(overlayDrag.origY + dy, -0.1, 1.1) }
          : clip),
      });
    };
    const up = () => {
      if (overlaySnapshotRef.current && overlaySnapshotRef.current !== projectRef.current) {
        pastRef.current.push(overlaySnapshotRef.current);
        if (pastRef.current.length > 80) pastRef.current.shift();
        futureRef.current = [];
        syncHistoryState();
      }
      overlaySnapshotRef.current = null;
      setOverlayDrag(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [overlayDrag, setProjectDirect, syncHistoryState]);

  useEffect(() => {
    if (!drag) return;
    const move = (event: PointerEvent) => {
      const current = projectRef.current;
      const clip = current.clips.find(item => item.id === drag.clipId);
      if (!clip) return;
      const delta = (event.clientX - drag.startX) / zoomRef.current;
      let next: DragPreview;
      if (drag.mode === 'move') {
        let start = Math.max(0, drag.origStart + delta);
        if (snapRef.current) {
          const beatPoints = beatSnapRef.current && beatInfoRef.current ? beatInfoRef.current.beats : [];
          const points = [0, currentTimeRef.current, ...beatPoints, ...current.clips.filter(item => item.trackId === clip.trackId && item.id !== clip.id).flatMap(item => [item.start, clipEnd(item)])];
          const match = points.find(point => Math.abs(point - start) < 0.12);
          if (match !== undefined) start = match;
        }
        start = resolveTrackStart(current, clip, start, drag.origDuration);
        next = { start, duration: drag.origDuration, inPoint: drag.origInPoint };
      } else if (drag.mode === 'trim-left') {
        const previousEnd = current.clips
          .filter(item => item.trackId === clip.trackId && item.id !== clip.id && clipEnd(item) <= drag.origStart + 0.001)
          .reduce((max, item) => Math.max(max, clipEnd(item)), 0);
        const speed = clip.speed || 1;
        const minBySource = clip.kind === 'video' || clip.kind === 'audio' ? Math.max(0, drag.origStart - drag.origInPoint / speed) : 0;
        const minStart = Math.max(previousEnd, minBySource);
        const start = clamp(drag.origStart + delta, minStart, drag.origStart + drag.origDuration - 0.2);
        const shift = start - drag.origStart;
        next = {
          start,
          duration: drag.origDuration - shift,
          inPoint: clip.kind === 'video' || clip.kind === 'audio' ? drag.origInPoint + shift * speed : 0,
        };
      } else {
        const nextClip = current.clips
          .filter(item => item.trackId === clip.trackId && item.id !== clip.id && item.start >= drag.origStart)
          .sort((a, b) => a.start - b.start)[0];
        const speed = clip.speed || 1;
        const sourceMax = (sourceDuration(current, clip) - drag.origInPoint) / speed;
        const maxByNext = nextClip ? nextClip.start - drag.origStart : 600;
        const maxDuration = Math.max(0.2, Math.min(sourceMax, maxByNext));
        next = {
          start: drag.origStart,
          duration: clamp(drag.origDuration + delta, 0.2, maxDuration),
          inPoint: drag.origInPoint,
        };
      }
      dragPreviewRef.current = next;
      setDragPreview(next);
    };
    const up = () => {
      const preview = dragPreviewRef.current;
      if (preview) {
        commit(current => ({
          ...current,
          clips: current.clips.map(item => item.id === drag.clipId
            ? { ...item, start: preview.start, duration: preview.duration, inPoint: preview.inPoint }
            : item),
        }));
      }
      dragPreviewRef.current = null;
      setDragPreview(null);
      setDrag(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [commit, drag]);

  const seekFromClientX = useCallback((clientX: number) => {
    const content = timelineContentRef.current;
    if (!content) return;
    const rect = content.getBoundingClientRect();
    seekTo((clientX - rect.left) / zoomRef.current);
  }, [seekTo]);

  useEffect(() => {
    if (!scrubbing) return;
    const move = (event: PointerEvent) => seekFromClientX(event.clientX);
    const up = () => setScrubbing(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [scrubbing, seekFromClientX]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (exportingRef.current) return;
      const target = event.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (event.code === 'Space') {
        event.preventDefault();
        togglePlay();
      } else if (event.key.toLowerCase() === 's') {
        event.preventDefault();
        splitSelected();
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        deleteSelected();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo(); else undo();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redo();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        seekTo(currentTimeRef.current - (event.shiftKey ? 0.1 : 1));
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        seekTo(currentTimeRef.current + (event.shiftKey ? 0.1 : 1));
      } else if (event.key.toLowerCase() === 't') {
        event.preventDefault();
        addText();
      } else if (event.key === 'Escape') {
        selectClip(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay, seekTo, undo, redo]);

  const selectClip = useCallback((id: string | null) => {
    selectedClipRef.current = id;
    setSelectedClipId(id);
    if (id) {
      setInspectorOpen(true);
      setLibraryOpen(false);
    }
  }, []);

  const updateClip = useCallback((id: string, patch: Partial<VideoClip>, groupKey?: string) => {
    commit(current => ({
      ...current,
      clips: current.clips.map(clip => clip.id === id ? { ...clip, ...patch } : clip),
    }), groupKey);
  }, [commit]);

  const setClipSpeed = useCallback((clipId: string, speed: number) => {
    commit(current => ({
      ...current,
      clips: current.clips.map(clip => {
        if (clip.id !== clipId) return clip;
        const oldSpeed = clip.speed || 1;
        const sourceSpan = clip.duration * oldSpeed;
        let duration = sourceSpan / speed;
        if (clip.kind === 'video' || clip.kind === 'audio') {
          const sourceMax = Math.max(0.2, sourceDuration(current, clip) - clip.inPoint);
          duration = Math.min(duration, sourceMax / speed);
        }
        const next = current.clips
          .filter(item => item.trackId === clip.trackId && item.id !== clip.id && item.start >= clip.start)
          .sort((a, b) => a.start - b.start)[0];
        if (next) duration = Math.min(duration, next.start - clip.start);
        return { ...clip, speed, duration: Math.max(0.2, duration) };
      }),
    }), `speed:${clipId}`);
  }, [commit]);

  const updateFilter = useCallback((clipId: string, key: keyof ClipFilters, value: number) => {
    commit(current => ({
      ...current,
      clips: current.clips.map(clip => clip.id === clipId
        ? { ...clip, filters: { ...DEFAULT_FILTERS, ...(clip.filters ?? {}), [key]: value } }
        : clip),
    }), `filter:${clipId}:${key}`);
  }, [commit]);

  const updateText = useCallback((id: string, patch: Partial<TextOverlayStyle>, groupKey?: string) => {
    commit(current => ({
      ...current,
      clips: current.clips.map(clip => clip.id === id && clip.text
        ? { ...clip, text: { ...clip.text, ...patch }, name: patch.content ? patch.content.slice(0, 28) : clip.name }
        : clip),
    }), groupKey ? `text:${id}:${groupKey}` : undefined);
  }, [commit]);

  const updateTrack = useCallback((id: VideoTrack['id'], patch: Partial<VideoTrack>) => {
    commit(current => ({ ...current, tracks: current.tracks.map(track => track.id === id ? { ...track, ...patch } : track) }));
  }, [commit]);

  const deleteSelected = useCallback(() => {
    const id = selectedClipRef.current;
    if (!id) return;
    commit(current => ({ ...current, clips: current.clips.filter(clip => clip.id !== id) }));
    selectClip(null);
    toast('Deleted');
  }, [commit, selectClip, toast]);

  const duplicateSelected = useCallback(() => {
    const id = selectedClipRef.current;
    const current = projectRef.current;
    const source = current.clips.find(clip => clip.id === id);
    if (!source) return;
    const start = source.trackId === 'overlay'
      ? clipEnd(source)
      : findFreeStart(current, source.trackId, clipEnd(source), source.duration);
    const copy: VideoClip = { ...source, id: uid('clip'), start };
    commit({ ...current, clips: [...current.clips, copy] });
    selectClip(copy.id);
  }, [commit, selectClip]);

  const splitSelected = useCallback(() => {
    const id = selectedClipRef.current;
    const time = currentTimeRef.current;
    const current = projectRef.current;
    const clip = current.clips.find(item => item.id === id);
    if (!clip) {
      toast('Select a clip first');
      return;
    }
    if (time <= clip.start + 0.08 || time >= clipEnd(clip) - 0.08) {
      toast('Move playhead into the clip');
      return;
    }
    const leftDuration = time - clip.start;
    const rightDuration = clip.duration - leftDuration;
    const right: VideoClip = {
      ...clip,
      id: uid('clip'),
      start: time,
      duration: rightDuration,
      inPoint: clip.kind === 'video' || clip.kind === 'audio' ? clip.inPoint + leftDuration * (clip.speed || 1) : 0,
    };
    const left: VideoClip = { ...clip, duration: leftDuration };
    commit({
      ...current,
      clips: current.clips.flatMap(item => item.id === clip.id ? [left, right] : [item]),
    });
    selectClip(right.id);
    toast('Split');
  }, [commit, selectClip, toast]);

  const addText = useCallback(() => {
    if (playingRef.current) {
      playingRef.current = false;
      setPlaying(false);
    }
    const at = findFreeStart(projectRef.current, 'overlay', currentTimeRef.current, 4);
    const clip = createTextClip(at);
    commit(current => ({ ...current, clips: [...current.clips, clip] }));
    selectClip(clip.id);
    setLibraryOpen(false);
    toast('Text added');
  }, [commit, selectClip, toast]);

  const applyAspect = useCallback((width: number, height: number) => {
    commit(current => {
      const ratio = height / current.height;
      return {
        ...current,
        width,
        height,
        clips: current.clips.map(clip => clip.text
          ? { ...clip, text: { ...clip.text, fontSize: Math.max(18, Math.round(clip.text.fontSize * ratio)) } }
          : clip),
      };
    });
  }, [commit]);

  const handleFiles = useCallback(async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (!list.length) return;
    for (const file of list) {
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      const kind = assetKindFromMime(file.type) ?? (['mp4', 'webm', 'mov', 'm4v', 'ogv'].includes(ext)
        ? 'video'
        : ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'].includes(ext)
          ? 'audio'
          : ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)
            ? 'image'
            : null);
      if (!kind) {
        toast('Unsupported file');
        continue;
      }
      if (file.size > 500 * 1024 * 1024) {
        toast('File is over 500 MB');
        continue;
      }
      const id = uid('media');
      const src = URL.createObjectURL(file);
      try {
        const asset = await buildVideoAsset(file, id, src, kind);
        await saveMediaBlob(id, file).catch(() => {});
        commit(current => ({
          ...current,
          assets: [...current.assets, asset],
          name: current.assets.length === 0 && current.name === 'Untitled video'
            ? file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').slice(0, 42)
            : current.name,
        }));
        toast('Imported');
      } catch {
        URL.revokeObjectURL(src);
        toast('Could not import');
      }
    }
  }, [commit, toast]);

  const addAssetToTimeline = useCallback((asset: VideoAsset) => {
    if (asset.missing || !asset.src) {
      toast('Media is missing');
      return;
    }
    if (playingRef.current) {
      setPlaying(false);
      playingRef.current = false;
    }
    const current = projectRef.current;
    const trackId: VideoTrack['id'] = asset.kind === 'video' ? 'video' : asset.kind === 'image' ? 'overlay' : 'audio';
    const baseDuration = asset.kind === 'image' ? 4 : Math.max(0.4, asset.duration || 5);
    const start = findFreeStart(current, trackId, currentTimeRef.current, baseDuration);
    const clip: VideoClip = {
      id: uid('clip'),
      trackId,
      kind: asset.kind,
      name: asset.name,
      assetId: asset.id,
      start,
      duration: baseDuration,
      inPoint: 0,
      speed: 1,
      opacity: 1,
      volume: asset.kind === 'image' ? 0 : 1,
      fadeIn: 0,
      fadeOut: 0,
      x: 0.5,
      y: 0.5,
      scale: asset.kind === 'image' ? 0.58 : 1,
      filters: { ...DEFAULT_FILTERS },
    };
    commit({ ...current, clips: [...current.clips, clip] });
    selectClip(clip.id);
    setLibraryOpen(false);
    toast('Added');
  }, [commit, selectClip, toast]);

  const removeAsset = useCallback((assetId: string) => {
    commit(current => ({
      ...current,
      assets: current.assets.filter(asset => asset.id !== assetId),
      clips: current.clips.filter(clip => clip.assetId !== assetId),
    }));
    if (selectedClipRef.current && !projectRef.current.clips.some(clip => clip.id === selectedClipRef.current)) {
      selectClip(null);
    }
    toast('Removed');
  }, [commit, selectClip, toast]);

  const renameProject = useCallback((name: string) => {
    commit(current => ({ ...current, name }), 'project:name');
  }, [commit]);

  useEffect(() => { beatInfoRef.current = beatInfo; }, [beatInfo]);
  useEffect(() => { beatSnapRef.current = beatSnap; }, [beatSnap]);

  const analyzeAudioBeats = useCallback(async (assetId?: string) => {
    const current = projectRef.current;
    const audioAsset =
      (assetId ? current.assets.find(a => a.id === assetId && a.kind === 'audio') : undefined) ??
      current.assets.find(a => a.kind === 'audio' && a.src && !a.missing);
    if (!audioAsset?.src) {
      toast('Import an audio track first', 'error');
      return;
    }
    try {
      const result = await decodeAudioBeats(audioAsset.src);
      setBeatInfo(result);
      toast(`${result.bpm} BPM · ${result.beats.length} beats detected`);
    } catch {
      toast('Could not analyze beats for that audio', 'error');
    }
  }, [toast]);

  const snapCutsToBeats = useCallback(() => {
    if (!beatInfo?.beats.length) {
      toast('Run Detect beats first', 'error');
      return;
    }
    commit(current => {
      const sorted = current.clips
        .filter(c => c.trackId === 'video')
        .sort((a, b) => a.start - b.start);
      let cursor = 0;
      const moved = new Map<string, number>();
      for (const clip of sorted) {
        let best = clip.start;
        let bestDist = 0.35;
        for (const b of beatInfo.beats) {
          const d = Math.abs(b - clip.start);
          if (d < bestDist && b >= cursor) {
            bestDist = d;
            best = b;
          }
        }
        const clamped = Math.max(cursor, best);
        moved.set(clip.id, clamped);
        cursor = clamped + clip.duration;
      }
      return {
        ...current,
        clips: current.clips.map(c => (moved.has(c.id) ? { ...c, start: moved.get(c.id)! } : c)),
      };
    });
    toast('Snapped cuts to nearest beats');
  }, [beatInfo, commit, toast]);

  const buildCaptionClip = useCallback((text: string, start: number, dur: number, idx: number): VideoClip => ({
    ...createTextClip(start, { content: text }),
    id: uid('cap'),
    name: `Caption ${idx + 1}`,
    duration: Math.max(0.4, dur),
    x: 0.5,
    y: 0.86,
    caption: true,
    text: {
      ...DEFAULT_TEXT,
      content: text,
      fontSize: 44,
      fontWeight: 600,
      color: '#FFFFFF',
      background: '#0F1115',
      backgroundOpacity: 0.74,
      width: 0.82,
      lineHeight: 1.2,
    },
  }), []);

  const generateCaptionsFromScript = useCallback(() => {
    const raw = captionScript.trim();
    if (!raw) {
      toast('Enter a script to time captions', 'error');
      return;
    }
    const parts = raw
      .split(/\n+|(?<=[.!?])\s+/)
      .map(s => s.trim())
      .filter(Boolean);
    const totalDur = Math.max(4, duration || parts.length * 2.5);
    const slice = totalDur / Math.max(1, parts.length);
    const nextCaps = parts.map((line, i) => buildCaptionClip(line, Number((i * slice).toFixed(2)), Math.max(0.6, Number((slice * 0.94).toFixed(2))), i));
    commit(current => ({
      ...current,
      clips: [...current.clips.filter(c => !c.caption), ...nextCaps],
    }));
    toast(`Generated ${nextCaps.length} timed captions`);
  }, [buildCaptionClip, captionScript, commit, duration, toast]);

  const importSubtitleFile = useCallback(async (file: File) => {
    const raw = await file.text();
    const cues = parseSrtOrVtt(raw);
    if (!cues.length) {
      toast('No valid cues found in subtitle file', 'error');
      return;
    }
    const nextCaps = cues.map((c, i) => buildCaptionClip(c.text, c.start, c.end - c.start, i));
    commit(current => ({
      ...current,
      clips: [...current.clips.filter(c => !c.caption), ...nextCaps],
    }));
    toast(`Imported ${nextCaps.length} subtitle cues`);
  }, [buildCaptionClip, commit, toast]);

  const exportSubtitles = useCallback((kind: 'srt' | 'vtt') => {
    const capClips = projectRef.current.clips
      .filter(c => c.kind === 'text' && (c.caption || c.text?.content))
      .filter(c => projectRef.current.clips.some(x => x.caption) ? Boolean(c.caption) : true)
      .sort((a, b) => a.start - b.start)
      .map(c => ({ start: c.start, end: clipEnd(c), text: c.text?.content ?? c.name }));
    if (!capClips.length) {
      toast('No captions or text clips to export', 'error');
      return;
    }
    const text = kind === 'srt' ? formatSrt(capClips) : formatVtt(capClips);
    const base = sanitizeVideoFilename(projectRef.current.name);
    downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${base}.${kind}`);
    toast(`Exported ${kind.toUpperCase()}`);
  }, [toast]);

  const toggleVoiceoverRecord = useCallback(async () => {
    if (recordingVo && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecordingVo(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast('Voiceover recording requires microphone support', 'error');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      rec.ondataavailable = ev => { if (ev.data.size > 0) chunks.push(ev.data); };
      rec.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
        const file = new File([blob], `voiceover-${Date.now()}.webm`, { type: blob.type });
        const src = URL.createObjectURL(blob);
        try {
          const id = uid('asset');
          const asset = await buildVideoAsset(file, id, src, 'audio');
          await saveMediaBlob(id, file).catch(() => {});
          const clip: VideoClip = {
            id: uid('clip'),
            trackId: 'audio',
            kind: 'audio',
            name: 'Voiceover',
            assetId: asset.id,
            start: currentTimeRef.current,
            duration: Math.max(0.5, asset.duration || 3),
            inPoint: 0,
            speed: 1,
            opacity: 1,
            volume: 1,
            fadeIn: 0.05,
            fadeOut: 0.05,
            x: 0.5,
            y: 0.5,
            scale: 1,
            filters: { ...DEFAULT_FILTERS },
          };
          commit(current => ({
            ...current,
            assets: [...current.assets, asset],
            clips: [...current.clips, clip],
          }));
          toast('Voiceover added to audio track');
        } catch {
          URL.revokeObjectURL(src);
          toast('Could not save recorded voiceover', 'error');
        }
      };
      mediaRecorderRef.current = rec;
      rec.start();
      setRecordingVo(true);
    } catch {
      toast('Microphone permission unavailable in this browser', 'error');
    }
  }, [commit, recordingVo, toast]);

  const speakScriptPreview = useCallback(() => {
    const caps = projectRef.current.clips
      .filter(c => c.kind === 'text' && (c.caption || c.text?.content))
      .sort((a, b) => a.start - b.start)
      .map(c => c.text?.content ?? '')
      .filter(Boolean)
      .join('. ');
    const text = captionScript.trim() || caps;
    if (!text) {
      toast('Write a script or generate captions first', 'error');
      return;
    }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      toast('Local speech synthesis unavailable', 'error');
      return;
    }
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
    toast('Reading script aloud locally');
  }, [captionScript, toast]);

  const newProject = useCallback(() => {
    saveVideoProject(projectRef.current);
    const fresh = createVideoProject();
    navigate(`/video/${fresh.id}`);
    toast('New project');
  }, [navigate, toast]);

  const startClipDrag = (event: React.PointerEvent, clip: VideoClip, mode: DragMode) => {
    if (event.button !== 0 || exportingRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    selectClip(clip.id);
    setDrag({
      clipId: clip.id,
      mode,
      startX: event.clientX,
      origStart: clip.start,
      origDuration: clip.duration,
      origInPoint: clip.inPoint,
    });
    dragPreviewRef.current = null;
    setDragPreview(null);
  };

  const startOverlayDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || exportingRef.current || playingRef.current) return;
    const id = selectedClipRef.current;
    const clip = projectRef.current.clips.find(item => item.id === id);
    if (!clip || (clip.kind !== 'text' && clip.kind !== 'image')) return;
    if (!activeClips(projectRef.current, 'overlay', currentTimeRef.current).some(item => item.id === clip.id)) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const projectRatio = projectRef.current.width / projectRef.current.height;
    const boxRatio = rect.width / rect.height;
    let contentWidth = rect.width;
    let contentHeight = rect.height;
    let contentLeft = rect.left;
    let contentTop = rect.top;
    if (boxRatio > projectRatio) {
      contentWidth = rect.height * projectRatio;
      contentLeft = rect.left + (rect.width - contentWidth) / 2;
    } else {
      contentHeight = rect.width / projectRatio;
      contentTop = rect.top + (rect.height - contentHeight) / 2;
    }
    event.preventDefault();
    overlaySnapshotRef.current = projectRef.current;
    setOverlayDrag({
      clipId: clip.id,
      startX: event.clientX,
      startY: event.clientY,
      origX: clip.x,
      origY: clip.y,
      rect: { left: contentLeft, top: contentTop, width: contentWidth, height: contentHeight },
    });
  };

  const ensureAudioGraph = useCallback(async (): Promise<AudioGraph | null> => {
    try {
      let graph = audioGraphRef.current;
      if (!graph) {
        const Ctx = window.AudioContext;
        if (!Ctx) return null;
        const ctx = new Ctx();
        const monitor = ctx.createGain();
        const capture = ctx.createGain();
        const destination = ctx.createMediaStreamDestination();
        monitor.connect(ctx.destination);
        capture.connect(destination);
        graph = { ctx, monitor, capture, destination };
        audioGraphRef.current = graph;
      }
      if (graph.ctx.state === 'suspended') await graph.ctx.resume();
      projectRef.current.assets.forEach(asset => {
        if (asset.kind === 'image' || sourceIdsRef.current.has(asset.id)) return;
        const el = mediaRefs.current.get(asset.id);
        if (!el || !(el instanceof HTMLMediaElement)) return;
        try {
          const source = graph.ctx.createMediaElementSource(el);
          source.connect(graph.monitor);
          source.connect(graph.capture);
          sourceIdsRef.current.add(asset.id);
        } catch {
          // The element may already be attached to another context.
        }
      });
      return graph;
    } catch {
      return null;
    }
  }, []);

  const exportVideo = useCallback(async () => {
    if (exportingRef.current) return;
    const current = projectRef.current;
    const total = projectDuration(current);
    if (!total) {
      toast('Add a clip first');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      toast('Recording unsupported');
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    exportingRef.current = true;
    exportCancelRef.current = false;
    setExporting(true);
    setExportProgress(0);
    setPlaying(false);
    playingRef.current = false;
    setSelectedClipId(null);
    selectedClipRef.current = null;
    currentTimeRef.current = 0;
    setCurrentTime(0);
    syncMedia(0, false);
    requestDraw();

    const graph = await ensureAudioGraph();
    const stream = (canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream }).captureStream?.(current.fps || 30);
    if (!stream) {
      exportingRef.current = false;
      setExporting(false);
      toast('Recording unsupported');
      return;
    }
    if (graph && current.assets.some(asset => asset.kind !== 'image')) {
      const audioTrack = graph.destination.stream.getAudioTracks()[0];
      if (audioTrack) stream.addTrack(audioTrack);
    }
    const mimeCandidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    const mimeType = mimeCandidates.find(type => MediaRecorder.isTypeSupported(type)) ?? '';
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 8_000_000 } : { videoBitsPerSecond: 8_000_000 });
    } catch {
      exportingRef.current = false;
      setExporting(false);
      stream.getTracks().forEach(track => track.stop());
      toast('Could not record');
      return;
    }
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    const stopped = new Promise<void>(resolve => { recorder.onstop = () => resolve(); });
    recorder.onerror = () => {
      exportCancelRef.current = true;
      toast('Recording failed');
    };
    recorder.start(250);
    const wallStart = performance.now();
    let raf = 0;
    let lastUi = 0;
    const finish = async (cancelled: boolean) => {
      cancelAnimationFrame(raf);
      syncMedia(0, false);
      try { recorder.stop(); } catch { /* already stopped */ }
      await stopped;
      stream.getTracks().forEach(track => track.stop());
      exportingRef.current = false;
      setExporting(false);
      setCurrentTime(0);
      currentTimeRef.current = 0;
      setExportProgress(1);
      if (!cancelled && chunks.length) {
        const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
        downloadBlob(blob, `${sanitizeVideoFilename(current.name)}.webm`);
        toast('Exported');
      } else if (cancelled) {
        toast('Cancelled');
      }
      requestDraw();
    };
    const tick = (now: number) => {
      if (exportCancelRef.current) {
        finish(true);
        return;
      }
      const time = Math.min(total, (now - wallStart) / 1000);
      currentTimeRef.current = time;
      syncMedia(time, true);
      const ctx = canvas.getContext('2d');
      if (ctx) renderVideoFrame(ctx, current, time, mediaRefs.current, { showGuides: false });
      if (now - lastUi > 120) {
        lastUi = now;
        setCurrentTime(time);
        setExportProgress(total ? time / total : 0);
      }
      if (time >= total) {
        finish(false);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }, [ensureAudioGraph, requestDraw, syncMedia, toast]);

  const cancelExport = useCallback(() => {
    exportCancelRef.current = true;
  }, []);

  const actions = useContextActions();
  const importMedia: MenuAction = { icon: 'upload', label: 'Import media', run: () => fileInputRef.current?.click() };
  const addTitle: MenuAction = { icon: 'text', label: 'Add text at playhead', shortcut: 'T', run: addText };
  const pauseForMenu = () => { if (playingRef.current) togglePlay(); };
  const timelineTime = (x: number) => (x - (timelineContentRef.current?.getBoundingClientRect().left ?? 0)) / zoomRef.current;
  const clipMenu = (clip: VideoClip) => actions(clip.text?.content || clip.name, point => {
    pauseForMenu();
    selectClip(clip.id);
    const here = timelineTime(point.x);
    const canSplit = (t: number) => t > clip.start + 0.08 && t < clipEnd(clip) - 0.08;
    const overlay = clip.trackId === 'overlay';
    const audible = clip.kind === 'video' || clip.kind === 'audio';
    const overlays = project.clips.filter(c => c.trackId === 'overlay');
    const reorder = (front: boolean) => commit(current => {
      const rest = current.clips.filter(c => c.id !== clip.id);
      return { ...current, clips: front ? [...rest, clip] : [clip, ...rest] };
    });
    return [
      { icon: 'duplicate', label: 'Duplicate clip', run: duplicateSelected },
      !point.keyboard && canSplit(here) && { icon: 'scissors', label: 'Split here', run: () => { seekTo(here); splitSelected(); } },
      { icon: 'split', label: 'Split at playhead', shortcut: 'S', disabled: !canSplit(currentTimeRef.current), run: splitSelected },
      { icon: 'skipStart', label: 'Go to clip start', run: () => seekTo(clip.start) },
      { icon: 'skipEnd', label: 'Go to clip end', run: () => seekTo(clipEnd(clip)) },
      null,
      overlay && { icon: 'alignCenter', label: 'Center on frame', run: () => updateClip(clip.id, { x: 0.5, y: 0.5 }) },
      overlay && { icon: 'layerFront', label: 'Bring to front', disabled: overlays.at(-1)?.id === clip.id, run: () => reorder(true) },
      overlay && { icon: 'layerBack', label: 'Send to back', disabled: overlays[0]?.id === clip.id, run: () => reorder(false) },
      clip.kind === 'text' && { icon: 'type', label: clip.text?.uppercase ? 'Use original case' : 'Uppercase text',
        run: () => updateText(clip.id, { uppercase: !clip.text?.uppercase }) },
      audible && { icon: clip.volume ? 'volumeOff' : 'volume', label: clip.volume ? 'Mute clip' : 'Restore volume',
        run: () => updateClip(clip.id, { volume: clip.volume ? 0 : 1 }) },
      audible && { icon: 'clock', label: 'Reset playback speed', disabled: clip.speed === 1, run: () => setClipSpeed(clip.id, 1) },
      (clip.kind === 'image' || clip.kind === 'video') && { icon: 'refresh', label: 'Reset filters',
        run: () => updateClip(clip.id, { filters: { ...DEFAULT_FILTERS } }) },
      null,
      { icon: 'trash', label: 'Delete clip', shortcut: 'Del', danger: true, run: deleteSelected },
    ];
  });

  const trackMenu = (track?: VideoTrack, lane = false) => actions(track?.name ?? 'Timeline', point => {
    pauseForMenu();
    const items: MenuItems = [];
    if (lane && !point.keyboard) {
      const time = timelineTime(point.x);
      items.push({ icon: 'clock', label: 'Move playhead here', disabled: time > duration, run: () => seekTo(time) });
    }
    if (track) {
      items.push(track.kind === 'audio'
        ? { icon: track.muted ? 'volume' : 'volumeOff', label: track.muted ? 'Unmute track' : 'Mute track',
            run: () => updateTrack(track.id, { muted: !track.muted }) }
        : { icon: track.hidden ? 'eye' : 'eyeOff', label: track.hidden ? 'Show track' : 'Hide track',
            run: () => updateTrack(track.id, { hidden: !track.hidden }) });
    }
    return [...items, addTitle, importMedia, null,
      { icon: 'bolt', label: snap ? 'Disable snapping' : 'Enable snapping', run: () => setSnap(!snap) },
      { icon: 'zoomIn', label: 'Zoom in', disabled: zoom >= 180, run: () => setZoom(Math.min(180, zoom + 12)) },
      { icon: 'zoomOut', label: 'Zoom out', disabled: zoom <= 34, run: () => setZoom(Math.max(34, zoom - 12)) },
    ];
  });

  const previewMenu = actions('Video preview', () => [
    { icon: playing ? 'pause' : 'play', label: playing ? 'Pause' : 'Play', shortcut: 'Space', disabled: !duration, run: togglePlay },
    { icon: 'loop', label: loop ? 'Disable loop' : 'Loop playback', run: () => setLoop(!loop) },
    addTitle, importMedia, null,
    ...VIDEO_ASPECTS.map(aspect => ({
      icon: 'fit' as const, label: 'Resize to ' + aspect.id,
      disabled: aspect.width === project.width && aspect.height === project.height,
      run: () => applyAspect(aspect.width, aspect.height),
    })),
    null,
    { icon: 'undo', label: 'Undo', shortcut: 'Ctrl+Z', disabled: !historyState.canUndo, run: undo },
    { icon: 'redo', label: 'Redo', shortcut: 'Ctrl+Y', disabled: !historyState.canRedo, run: redo },
  ]);

  const totalClips = project.clips.length;

  return (
    <div
      ref={containerRef}
      className={`video-editor ${exporting ? 'is-exporting' : ''} ${overlayDrag ? 'is-overlay-drag' : ''}`}
      data-clips={clipCount}
      data-width={project.width}
      data-height={project.height}
      data-duration={duration}
      data-current-time={currentTime}
      data-playing={playing}
      onDragOver={event => event.preventDefault()}
      onDrop={event => {
        event.preventDefault();
        if (event.dataTransfer.files.length) handleFiles(event.dataTransfer.files);
      }}
    >
      <header className="vd-header">
        <div className="vd-left">
          <Link to="/videos" className="vd-back" title="Back to videos"><EditrimIcon name="arrowLeft" size={17} /></Link>
          <Logo size={26} wordmark={false} />
          <div className="vd-title-wrap">
            <input value={project.name} onChange={event => renameProject(event.target.value)} aria-label="Video project name" />
            <span className="vd-save-status" aria-live="polite">{saveState === 'saving' ? 'Saving' : saveState === 'error' ? 'Save failed' : 'Saved'}</span>
          </div>
        </div>
        <div className="vd-header-center">
          <GlassButtonGroup size="sm" material="clear" aria-label="History">
            <GlassButtonGroupItem onClick={undo} disabled={!historyState.canUndo} title="Undo" aria-label="Undo">
              <EditrimIcon name="undo" size={16} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem onClick={redo} disabled={!historyState.canRedo} title="Redo" aria-label="Redo">
              <EditrimIcon name="redo" size={16} />
            </GlassButtonGroupItem>
          </GlassButtonGroup>
        </div>
        <div className="vd-right">
          <OnboardingGuide id="video" />
          <button className="vd-mobile-btn" onClick={() => { setLibraryOpen(v => !v); setInspectorOpen(false); }} title="Media library"><EditrimIcon name="film" size={15} /><span>Media</span></button>
          <button className="vd-mobile-btn" onClick={() => { setInspectorOpen(v => !v); setLibraryOpen(false); }} title="Properties"><EditrimIcon name="sliders" size={15} /><span>Edit</span></button>
          <GlassButton
            material="clear"
            size="sm"
            className="vd-import-btn"
            data-tour="video-import"
            onClick={() => fileInputRef.current?.click()}
            icon={<EditrimIcon name="upload" size={15} />}
            iconPosition="start"
          >
            <span>Import</span>
          </GlassButton>
          <GlassButton
            material="tinted"
            size="sm"
            className="vd-export-btn bg-[#D8F55A] text-[#14130F]"
            data-tour="video-export"
            onClick={exportVideo}
            disabled={!clipCount || exporting}
            icon={<EditrimIcon name="download" size={15} />}
            iconPosition="start"
          >
            <span>{exporting ? 'Rendering' : 'Export'}</span>
          </GlassButton>
        </div>
      </header>

      <div className="vd-body">
        <aside className={`vd-panel vd-library ${libraryOpen ? 'is-open' : ''}`}>
          <div className="vd-panel-head">
            <div className="vd-lib-tabs" role="tablist" aria-label="Library panel">
              <button type="button" className={libraryTab === 'media' ? 'is-active' : ''} onClick={() => setLibraryTab('media')}>Media</button>
              <button type="button" className={libraryTab === 'captions' ? 'is-active' : ''} onClick={() => setLibraryTab('captions')}>Captions</button>
            </div>
            <button className="vd-panel-close" onClick={() => setLibraryOpen(false)} aria-label="Close media library"><EditrimIcon name="close" size={15} /></button>
          </div>
          {libraryTab === 'media' ? (
            <>
              <input
                ref={fileInputRef}
                className="vd-file-input"
                type="file"
                accept="video/*,image/*,audio/*"
                multiple
                onChange={event => {
                  if (event.target.files) handleFiles(event.target.files);
                  event.target.value = '';
                }}
              />
              <div className="vd-library-actions">
                <button className="vd-primary-btn" onClick={() => fileInputRef.current?.click()}><EditrimIcon name="upload" size={15} /> Import</button>
                <button className="vd-ghost-btn" onClick={addText}><EditrimIcon name="text" size={15} /> Text</button>
              </div>
              {project.assets.length > 0 && (
                <div className="vd-media-list">
                  {project.assets.map(asset => (
                    <div
                      key={asset.id}
                      className={`vd-media-card ${asset.missing ? 'is-missing' : ''}`}
                      data-asset-id={asset.id} tabIndex={0} aria-label={asset.name}
                      {...actions(asset.name, () => [
                        { icon: 'plus', label: 'Add to timeline', disabled: !!asset.missing || !asset.src, run: () => addAssetToTimeline(asset) },
                        importMedia,
                        null,
                        { icon: 'trash', label: 'Remove media', danger: true, run: () => {
                          const count = project.clips.filter(clip => clip.assetId === asset.id).length;
                          if (!count || window.confirm(`Remove this media and ${count} linked clip(s) from the timeline?`)) removeAsset(asset.id);
                        } },
                      ])}
                      data-kind={asset.kind}
                      onClick={() => addAssetToTimeline(asset)}
                      title={asset.missing ? 'Missing media — re-import the file' : 'Add to timeline'}
                    >
                      <div className="vd-media-thumb" style={{ backgroundImage: `url(${asset.thumbnail})` }}>
                        <span className="vd-media-kind"><EditrimIcon name={KIND_ICONS[asset.kind]} size={12} /></span>
                        <span className="vd-media-duration">{asset.kind === 'image' ? 'still' : formatTimecode(asset.duration, false)}</span>
                        <span className="vd-media-add"><EditrimIcon name="plus" size={14} /></span>
                      </div>
                      <div className="vd-media-meta">
                        <strong>{asset.name}</strong>
                      </div>
                      <button
                        className="vd-media-remove"
                        onClick={event => { event.stopPropagation(); removeAsset(asset.id); }}
                        title="Remove media"
                        aria-label={`Remove ${asset.name}`}
                      >
                        <EditrimIcon name="trash" size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="vd-captions-pane">
              <textarea
                className="vd-caption-script"
                rows={4}
                placeholder="Paste narration or script lines to split into timed captions..."
                value={captionScript}
                onChange={e => setCaptionScript(e.target.value)}
              />
              <div className="vd-caption-actions">
                <button type="button" className="vd-primary-btn" onClick={generateCaptionsFromScript}>
                  Generate timed captions
                </button>
                <button type="button" className="vd-ghost-btn" onClick={speakScriptPreview} title="Read script aloud locally">
                  Read aloud
                </button>
              </div>
              <div className="vd-caption-actions">
                <button type="button" className="vd-ghost-btn" onClick={() => subtitleInputRef.current?.click()}>
                  Import .srt / .vtt
                </button>
                <button type="button" className="vd-ghost-btn" onClick={() => exportSubtitles('srt')}>Export .srt</button>
                <button type="button" className="vd-ghost-btn" onClick={() => exportSubtitles('vtt')}>Export .vtt</button>
              </div>
              <input
                ref={subtitleInputRef}
                type="file"
                accept=".srt,.vtt,text/vtt,application/x-subrip"
                hidden
                onChange={e => {
                  const file = e.target.files?.[0];
                  if (file) void importSubtitleFile(file);
                  e.target.value = '';
                }}
              />
              <div className="vd-caption-actions">
                <button
                  type="button"
                  className={`vd-ghost-btn ${recordingVo ? 'is-recording' : ''}`}
                  onClick={() => void toggleVoiceoverRecord()}
                >
                  <EditrimIcon name="record" size={13} />
                  {recordingVo ? 'Stop recording' : 'Record voiceover'}
                </button>
              </div>
              <div className="vd-caption-list">
                {project.clips
                  .filter(c => c.kind === 'text' && c.caption)
                  .sort((a, b) => a.start - b.start)
                  .map(cap => (
                    <div key={cap.id} className="vd-caption-cue" onClick={() => { selectClip(cap.id); seekTo(cap.start); }}>
                      <small>{formatTimecode(cap.start, false)} · {cap.duration.toFixed(1)}s</small>
                      <input
                        value={cap.text?.content ?? ''}
                        onChange={e => updateText(cap.id, { content: e.target.value }, `cap-${cap.id}`)}
                      />
                    </div>
                  ))}
              </div>
            </div>
          )}
        </aside>

        <main className="vd-main">
          <div className="vd-stage" ref={stageRef} data-tour="video-preview">
            
            <div {...previewMenu} tabIndex={0} aria-label="Video canvas" className={`vd-canvas-wrap ${selectedClip && (selectedClip.kind === 'text' || selectedClip.kind === 'image') ? 'has-draggable-overlay' : ''}`} onPointerDown={startOverlayDrag}>
              <canvas ref={canvasRef} width={project.width} height={project.height} aria-label="Video preview" />
              {clipCount === 0 && (
                <div className="vd-empty-stage">
                  <span className="vd-empty-mark"><EditrimIcon name="film" size={30} /></span>
                  <h2>No clips</h2>
                  <div>
                    <button className="vd-primary-btn" onClick={() => fileInputRef.current?.click()}><EditrimIcon name="upload" size={15} /> Import video</button>
                    <button className="vd-ghost-btn" onClick={addText}><EditrimIcon name="text" size={15} /> Add text</button>
                  </div>
                </div>
              )}
            </div>
            <div className="vd-transport">
              <div className="vd-transport-left">
                <IconButton icon="skipStart" label="Go to start" onClick={() => seekTo(0)} />
                <IconButton icon="chevronLeft" label="Back one second" onClick={() => seekTo(currentTime - 1)} />
                <button className="vd-play" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}>
                  <EditrimIcon name={playing ? 'pause' : 'play'} size={20} />
                </button>
                <IconButton icon="chevronRight" label="Forward one second" onClick={() => seekTo(currentTime + 1)} />
                <IconButton icon="skipEnd" label="Go to end" onClick={() => seekTo(duration)} />
                <span className="vd-time"><b>{formatTimecode(currentTime)}</b><small>/ {formatTimecode(duration)}</small></span>
              </div>
              <div className="vd-transport-right">
                <div className="vd-volume">
                  <EditrimIcon name={masterVolume === 0 ? 'volumeOff' : 'volume'} size={15} />
                  <input type="range" min={0} max={1} step={0.01} value={masterVolume} onChange={event => setMasterVolume(Number(event.target.value))} aria-label="Master volume" />
                </div>
                <IconButton icon="loop" label="Loop playback" onClick={() => setLoop(value => !value)} active={loop} />
                <IconButton icon="fit" label="Fullscreen preview" onClick={() => stageRef.current?.requestFullscreen?.().catch(() => {})} />
              </div>
            </div>
          </div>

          <section className="vd-timeline" aria-label="Video timeline" data-tour="video-timeline">
            <div className="vd-timeline-toolbar">
              <div className="vd-timeline-title"><strong>Timeline</strong></div>
              <div className="vd-timeline-tools">
                <GlassButtonGroup size="sm" material="clear" aria-label="Clip actions">
                  <GlassButtonGroupItem onClick={splitSelected} disabled={!selectedClip} title="Split at playhead (S)" aria-label="Split at playhead (S)">
                    <EditrimIcon name="scissors" size={15} />
                  </GlassButtonGroupItem>
                  <GlassButtonGroupItem onClick={duplicateSelected} disabled={!selectedClip} title="Duplicate selected (Ctrl+D)" aria-label="Duplicate selected (Ctrl+D)">
                    <EditrimIcon name="duplicate" size={15} />
                  </GlassButtonGroupItem>
                  <GlassButtonGroupItem onClick={deleteSelected} disabled={!selectedClip} title="Delete selected (Del)" aria-label="Delete selected (Del)">
                    <EditrimIcon name="trash" size={15} />
                  </GlassButtonGroupItem>
                </GlassButtonGroup>
                <span className="vd-tool-sep" />
                <IconButton icon="text" label="Add text overlay (T)" onClick={addText} />
                <button className="vd-snap" onClick={() => { setLibraryTab('captions'); setLibraryOpen(true); }} title="Captions, SRT/VTT & Voiceover">
                  Captions
                </button>
                <button className="vd-snap" onClick={() => void analyzeAudioBeats()} title="Analyze audio beats">
                  <EditrimIcon name="waveform" size={13} /> {beatInfo ? `${beatInfo.bpm} BPM` : 'Detect beats'}
                </button>
                {beatInfo && beatInfo.beats.length > 0 && (
                  <>
                    <button className={`vd-snap ${beatSnap ? 'is-active' : ''}`} onClick={() => setBeatSnap(v => !v)} title="Snap clip drags to beats">
                      Beat snap
                    </button>
                    <button className="vd-snap" onClick={snapCutsToBeats} title="Align video cuts to nearest detected beats">
                      Snap cuts
                    </button>
                  </>
                )}
                <button className={`vd-snap ${snap ? 'is-active' : ''}`} onClick={() => setSnap(value => !value)} title="Snap clips and playhead"><EditrimIcon name="bolt" size={14} /> Snap</button>
                <span className="vd-tool-sep" />
                <GlassButtonGroup size="sm" material="clear" aria-label="Timeline zoom">
                  <GlassButtonGroupItem onClick={() => setZoom(value => clamp(value - 12, 34, 180))} title="Zoom out timeline" aria-label="Zoom out timeline">
                    <EditrimIcon name="zoomOut" size={15} />
                  </GlassButtonGroupItem>
                  <GlassButtonGroupItem onClick={() => setZoom(value => clamp(value + 12, 34, 180))} title="Zoom in timeline" aria-label="Zoom in timeline">
                    <EditrimIcon name="zoomIn" size={15} />
                  </GlassButtonGroupItem>
                </GlassButtonGroup>
              </div>
            </div>
            <div className="vd-timeline-body">
              <div className="vd-track-heads">
                <div className="vd-track-head-spacer" />
                {project.tracks.map(track => (
                  <div className="vd-track-head" key={track.id} tabIndex={0} aria-label={track.name} {...trackMenu(track)}>
                    <span className={`vd-track-icon is-${track.kind}`}><EditrimIcon name={TRACK_ICONS[track.kind]} size={15} /></span>
                    <div><strong>{track.name}</strong></div>
                    <div className="vd-track-actions">
                      {track.kind === 'audio' ? (
                        <IconButton icon={track.muted ? 'volumeOff' : 'volume'} label={track.muted ? 'Unmute track' : 'Mute track'} onClick={() => updateTrack(track.id, { muted: !track.muted })} active={!track.muted} />
                      ) : (
                        <IconButton icon={track.hidden ? 'eyeOff' : 'eye'} label={track.hidden ? 'Show track' : 'Hide track'} onClick={() => updateTrack(track.id, { hidden: !track.hidden })} active={!track.hidden} />
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <div className="vd-timeline-scroll" ref={timelineScrollRef}>
                <div
                  className="vd-timeline-content"
                  ref={timelineContentRef}
                  style={{ width: contentWidth, '--vd-grid': `${zoom}px` } as React.CSSProperties}
                  onPointerDown={event => {
                    if (event.button !== 0 || (event.target as HTMLElement).closest('.vd-clip')) return;
                    event.preventDefault();
                    setScrubbing(true);
                    seekFromClientX(event.clientX);
                  }}
                >
                  <div className="vd-ruler" tabIndex={0} aria-label="Timeline ruler" {...trackMenu(undefined, true)}>
                    {Array.from({ length: Math.ceil(contentWidth / zoom) + 1 }, (_, index) => {
                      const major = zoom >= 110 ? index % 1 === 0 : zoom >= 60 ? index % 2 === 0 : index % 5 === 0;
                      return (
                        <span key={index} className={`vd-tick ${major ? 'is-major' : ''}`} style={{ left: index * zoom }}>
                          {major && <b>{formatTimecode(index, false)}</b>}
                        </span>
                      );
                    })}
                    {beatInfo?.beats.map((t, i) => (
                      <span key={`b-${i}`} className="vd-beat-mark" style={{ left: t * zoom }} title={`Beat ${t.toFixed(2)}s`} />
                    ))}
                  </div>
                  {project.tracks.map(track => (
                    <div {...trackMenu(track, true)} className={`vd-lane vd-lane-${track.kind} ${track.hidden ? 'is-hidden' : ''}`} key={track.id}>
                      {project.clips.filter(clip => clip.trackId === track.id).map(clip => {
                        const preview = drag?.clipId === clip.id ? dragPreview : null;
                        const start = preview?.start ?? clip.start;
                        const clipDuration = preview?.duration ?? clip.duration;
                        const asset = clip.assetId ? project.assets.find(item => item.id === clip.assetId) : undefined;
                        const width = Math.max(18, clipDuration * zoom);
                        const backgroundImage = clip.kind === 'image' && asset?.thumbnail
                          ? `linear-gradient(90deg, rgba(11,9,17,.22), rgba(11,9,17,.72)), url(${asset.thumbnail})`
                          : undefined;
                        return (
                          <div
                            key={clip.id}
                            className={`vd-clip vd-clip-${clip.kind} ${selectedClipId === clip.id ? 'is-selected' : ''} ${drag?.clipId === clip.id ? 'is-dragging' : ''}`}
                            data-clip-id={clip.id} tabIndex={0} aria-label={clip.text?.content || clip.name} {...clipMenu(clip)}
                            data-kind={clip.kind}
                            style={{
                              left: start * zoom,
                              width,
                              backgroundImage,
                              '--clip-color': clipColor(clip.kind),
                            } as React.CSSProperties}
                            onPointerDown={event => startClipDrag(event, clip, 'move')}
                          >
                            <span className="vd-trim vd-trim-left" onPointerDown={event => startClipDrag(event, clip, 'trim-left')} />
                            <div className="vd-clip-content">
                              <span className="vd-clip-icon"><EditrimIcon name={KIND_ICONS[clip.kind]} size={12} /></span>
                              <span className="vd-clip-name">{clip.kind === 'text' ? (clip.text?.content ?? clip.name) : clip.name}</span>
                              {clip.speed && clip.speed !== 1 && <span className="vd-clip-speed">{clip.speed}×</span>}
                              {width > 110 && <span className="vd-clip-time">{formatTimecode(clipDuration, false)}</span>}
                            </div>
                            {clip.kind === 'audio' && asset?.waveform && (
                              <span className="vd-waveform" aria-hidden="true">
                                {asset.waveform.slice(0, 58).map((peak, index) => <i key={index} style={{ height: `${Math.max(8, peak * 34)}px` }} />)}
                              </span>
                            )}
                            <span className="vd-trim vd-trim-right" onPointerDown={event => startClipDrag(event, clip, 'trim-right')} />
                          </div>
                        );
                      })}
                    </div>
                  ))}
                  <div className="vd-playhead" style={{ left: currentTime * zoom }}><span /></div>
                </div>
              </div>
            </div>
          </section>
        </main>

        <aside className={`vd-panel vd-inspector ${inspectorOpen ? 'is-open' : ''}`}>
          <div className="vd-panel-head">
            <h2>{selectedClip ? 'Clip' : 'Project'}</h2>
            <button className="vd-panel-close" onClick={() => setInspectorOpen(false)} aria-label="Close inspector"><EditrimIcon name="close" size={15} /></button>
          </div>
          <div className="vd-inspector-scroll">
            {selectedClip ? (
              <>
                <div className="vd-selected-head">
                  <span className={`vd-selected-icon is-${selectedClip.kind}`}><EditrimIcon name={KIND_ICONS[selectedClip.kind]} size={16} /></span>
                  <div><strong>{selectedClip.kind === 'text' ? (selectedClip.text?.content ?? selectedClip.name) : selectedClip.name}</strong></div>
                  <div className="vd-selected-actions">
                    <IconButton icon="duplicate" label="Duplicate clip" onClick={duplicateSelected} />
                    <IconButton icon="trash" label="Delete clip" onClick={deleteSelected} />
                  </div>
                </div>
                <div className="vd-inspector-section">
                  <div className="vd-section-title"><span>Timing</span></div>
                  <div className="vd-inspector-grid">
                    <Field label="Start"><input type="number" step="0.1" min={0} value={Number(selectedClip.start.toFixed(2))} onChange={event => updateClip(selectedClip.id, { start: Math.max(0, Number(event.target.value)) }, 'timing:start')} /></Field>
                    <Field label="Duration"><input type="number" step="0.1" min={0.2} value={Number(selectedClip.duration.toFixed(2))} onChange={event => updateClip(selectedClip.id, { duration: Math.max(0.2, Number(event.target.value)) }, 'timing:duration')} /></Field>
                  </div>
                  <div className="vd-inspector-grid">
                    <Field label="Fade in"><input type="number" step="0.1" min={0} max={5} value={selectedClip.fadeIn} onChange={event => updateClip(selectedClip.id, { fadeIn: clamp(Number(event.target.value), 0, 5) }, 'fade:in')} /></Field>
                    <Field label="Fade out"><input type="number" step="0.1" min={0} max={5} value={selectedClip.fadeOut} onChange={event => updateClip(selectedClip.id, { fadeOut: clamp(Number(event.target.value), 0, 5) }, 'fade:out')} /></Field>
                  </div>
                  {selectedClip.kind !== 'text' && <RangeField label="Opacity" value={selectedClip.opacity} min={0} max={1} step={0.01} suffix="" onChange={value => updateClip(selectedClip.id, { opacity: value }, 'opacity')} />}
                  {(selectedClip.kind === 'video' || selectedClip.kind === 'audio') && (
                    <>
                      <RangeField label="Volume" value={selectedClip.volume} min={0} max={1} step={0.01} suffix="" onChange={value => updateClip(selectedClip.id, { volume: value }, 'volume')} />
                      <Field label="Speed">
                        <select value={selectedClip.speed ?? 1} onChange={event => setClipSpeed(selectedClip.id, Number(event.target.value))}>
                          {[0.5, 0.75, 1, 1.25, 1.5, 2].map(value => <option key={value} value={value}>{value}×</option>)}
                        </select>
                      </Field>
                    </>
                  )}
                  {selectedClip.kind === 'video' && (
                    <>
                      <RangeField label="Zoom" value={selectedClip.scale || 1} min={1} max={2.5} step={0.01} suffix="×" onChange={value => updateClip(selectedClip.id, { scale: value }, 'scale')} />
                      <div className="vd-inspector-grid">
                        <Field label="Transition in">
                          <select
                            value={selectedClip.transitionIn?.kind ?? 'none'}
                            onChange={e => updateClip(selectedClip.id, {
                              transitionIn: {
                                kind: e.target.value as ClipTransitionKind,
                                duration: selectedClip.transitionIn?.duration ?? 0.5,
                              },
                            })}
                          >
                            <option value="none">None</option>
                            <option value="fade">Fade</option>
                            <option value="slideLeft">Slide left</option>
                            <option value="slideUp">Slide up</option>
                            <option value="zoom">Zoom</option>
                            <option value="wipe">Wipe</option>
                          </select>
                        </Field>
                        <Field label="Trans. dur (s)">
                          <input
                            type="number"
                            step="0.1"
                            min={0.1}
                            max={2}
                            value={selectedClip.transitionIn?.duration ?? 0.5}
                            onChange={e => updateClip(selectedClip.id, {
                              transitionIn: {
                                kind: selectedClip.transitionIn?.kind ?? 'fade',
                                duration: clamp(Number(e.target.value) || 0.5, 0.1, 2),
                              },
                            }, 'transition-dur')}
                          />
                        </Field>
                      </div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ width: '100%', marginTop: 6 }}
                        onClick={() => {
                          const nextTrans = selectedClip.transitionIn ?? { kind: 'fade' as ClipTransitionKind, duration: 0.5 };
                          commit(current => ({
                            ...current,
                            clips: current.clips.map(clip =>
                              clip.kind === 'video' ? { ...clip, transitionIn: { ...nextTrans } } : clip,
                            ),
                          }));
                          toast('Transition applied to all video clips');
                        }}
                      >
                        Apply transition to all clips
                      </button>
                    </>
                  )}
                  {selectedClip.kind === 'image' && (
                    <>
                      <RangeField label="Size" value={selectedClip.scale} min={0.08} max={1.3} step={0.01} suffix="" onChange={value => updateClip(selectedClip.id, { scale: value }, 'scale')} />
                      <div className="vd-inspector-grid">
                        <Field label="X"><input type="range" min={0} max={1} step={0.01} value={selectedClip.x} onChange={event => updateClip(selectedClip.id, { x: Number(event.target.value) }, 'x')} /></Field>
                        <Field label="Y"><input type="range" min={0} max={1} step={0.01} value={selectedClip.y} onChange={event => updateClip(selectedClip.id, { y: Number(event.target.value) }, 'y')} /></Field>
                      </div>
                    </>
                  )}
                </div>
                {(selectedClip.kind === 'video' || selectedClip.kind === 'image') && (
                  <div className="vd-inspector-section">
                    <div className="vd-section-title"><span>Look</span></div>
                    <RangeField label="Brightness" value={selectedFilters.brightness} min={0.5} max={1.5} step={0.01} suffix="" onChange={value => updateFilter(selectedClip.id, 'brightness', value)} />
                    <RangeField label="Contrast" value={selectedFilters.contrast} min={0.5} max={1.5} step={0.01} suffix="" onChange={value => updateFilter(selectedClip.id, 'contrast', value)} />
                    <RangeField label="Saturation" value={selectedFilters.saturation} min={0} max={2} step={0.01} suffix="" onChange={value => updateFilter(selectedClip.id, 'saturation', value)} />
                    <RangeField label="Blur" value={selectedFilters.blur} min={0} max={12} step={0.5} suffix="px" onChange={value => updateFilter(selectedClip.id, 'blur', value)} />
                  </div>
                )}
                {selectedClip.kind === 'text' && selectedClip.text && (
                  <div className="vd-inspector-section">
                    <div className="vd-section-title"><span>Text</span></div>
                    <Field label="Content"><textarea rows={3} value={selectedClip.text.content} onChange={event => updateText(selectedClip.id, { content: event.target.value }, 'content')} /></Field>
                    <Field label="Font">
                      <select
                        value={selectedClip.text.fontFamily}
                        onChange={event => {
                          const nextFont = FONTS.find(font => font.family === event.target.value);
                          const weight = nextFont?.weights.includes(selectedClip.text?.fontWeight ?? 400)
                            ? selectedClip.text?.fontWeight ?? 400
                            : nextFont?.weights[0] ?? 400;
                          updateText(selectedClip.id, { fontFamily: event.target.value, fontWeight: weight }, 'font');
                        }}
                      >
                        {FONTS.map(font => <option key={font.family} value={font.family}>{font.label}</option>)}
                      </select>
                    </Field>
                    <Field label="Motion">
                      <select value={selectedClip.text.motion ?? 'none'} onChange={event => updateText(selectedClip.id, { motion: event.target.value as TextOverlayStyle['motion'] }, 'motion')}>
                        <option value="none">None</option>
                        <option value="fade">Fade</option>
                        <option value="rise">Rise</option>
                        <option value="pop">Pop</option>
                      </select>
                    </Field>
                    <div className="vd-inspector-grid">
                      <Field label="Size"><input type="number" min={12} max={320} value={Math.round(selectedClip.text.fontSize)} onChange={event => updateText(selectedClip.id, { fontSize: clamp(Number(event.target.value), 12, 320) }, 'size')} /></Field>
                      <Field label="Weight">
                        <select value={selectedClip.text.fontWeight} onChange={event => updateText(selectedClip.id, { fontWeight: Number(event.target.value) }, 'weight')}>
                          {(FONTS.find(font => font.family === selectedClip.text?.fontFamily)?.weights ?? [400, 700]).map(weight => <option key={weight} value={weight}>{weight}</option>)}
                        </select>
                      </Field>
                    </div>
                    <div className="vd-swatch-row">
                      <label className="vd-color-field"><span>Colour</span><input type="color" value={selectedClip.text.color} onChange={event => updateText(selectedClip.id, { color: event.target.value }, 'color')} /><b>{selectedClip.text.color}</b></label>
                      <div className="vd-align-buttons">
                        {(['left', 'center', 'right'] as const).map(align => (
                          <button key={align} className={selectedClip.text?.align === align ? 'is-active' : ''} onClick={() => updateText(selectedClip.id, { align })} title={`Align ${align}`}>
                            <EditrimIcon name={align === 'left' ? 'alignLeft' : align === 'right' ? 'alignRight' : 'alignCenter'} size={14} />
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="vd-swatch-row">
                      <label className="vd-color-field"><span>Box</span><input type="color" value={selectedClip.text.background} onChange={event => updateText(selectedClip.id, { background: event.target.value }, 'background')} /><b>{Math.round(selectedClip.text.backgroundOpacity * 100)}%</b></label>
                      <input className="vd-inline-range" type="range" min={0} max={1} step={0.01} value={selectedClip.text.backgroundOpacity} onChange={event => updateText(selectedClip.id, { backgroundOpacity: Number(event.target.value) }, 'bgopacity')} />
                    </div>
                    <RangeField label="Width" value={selectedClip.text.width} min={0.15} max={1} step={0.01} suffix="" onChange={value => updateText(selectedClip.id, { width: value }, 'width')} />
                    <div className="vd-inspector-grid">
                      <Field label="X"><input type="range" min={0} max={1} step={0.01} value={selectedClip.x} onChange={event => updateClip(selectedClip.id, { x: Number(event.target.value) }, 'x')} /></Field>
                      <Field label="Y"><input type="range" min={0} max={1} step={0.01} value={selectedClip.y} onChange={event => updateClip(selectedClip.id, { y: Number(event.target.value) }, 'y')} /></Field>
                    </div>
                    <div className="vd-toggle-row">
                      <label><input type="checkbox" checked={selectedClip.text.uppercase} onChange={event => updateText(selectedClip.id, { uppercase: event.target.checked }, 'uppercase')} /> Uppercase</label>
                      <label><input type="checkbox" checked={selectedClip.text.shadow} onChange={event => updateText(selectedClip.id, { shadow: event.target.checked }, 'shadow')} /> Shadow</label>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <>
                
                <div className="vd-inspector-section">
                  <div className="vd-section-title"><span>Aspect</span><span>{project.width} × {project.height}</span></div>
                  <div className="vd-aspect-grid">
                    {VIDEO_ASPECTS.map(aspect => (
                      <button key={aspect.id} className={project.width === aspect.width && project.height === aspect.height ? 'is-active' : ''} onClick={() => applyAspect(aspect.width, aspect.height)}>
                        <span className={`vd-aspect-shape is-${aspect.id.replace(':', '-')}`} />
                        <b>{aspect.id}</b>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="vd-inspector-section">
                  <div className="vd-section-title"><span>Project</span></div>
                  <div className="vd-inspector-grid">
                    <Field label="Frame rate">
                      <select value={project.fps} onChange={event => commit(current => ({ ...current, fps: Number(event.target.value) }))}>
                        <option value={24}>24 fps</option>
                        <option value={30}>30 fps</option>
                        <option value={60}>60 fps</option>
                      </select>
                    </Field>
                    <Field label="Background">
                      <div className="vd-color-row"><input type="color" value={project.background} onChange={event => commit(current => ({ ...current, background: event.target.value }), 'project:background')} /><b>{project.background}</b></div>
                    </Field>
                  </div>
                  <div className="vd-project-meta">{formatTimecode(duration)} · {totalClips} clips</div>
                </div>
                <div className="vd-inspector-section">
                  <div className="vd-section-title"><span>Mix</span></div>
                  {project.tracks.map(track => (
                    <RangeField
                      key={track.id}
                      label={track.name}
                      value={track.volume}
                      min={0}
                      max={1}
                      step={0.01}
                      suffix=""
                      onChange={value => updateTrack(track.id, { volume: value })}
                    />
                  ))}
                </div>
                <div className="vd-inspector-section">
                  <button className="vd-danger-link" onClick={newProject}><EditrimIcon name="refresh" size={14} /> New project</button>
                </div>
              </>
            )}
          </div>
        </aside>
      </div>

      <div className="vd-media-pool" aria-hidden="true">
        {project.assets.map(asset => {
          if (asset.missing || !asset.src) return null;
          if (asset.kind === 'image') {
            return (
              <img
                key={asset.id}
                ref={element => {
                  if (element) mediaRefs.current.set(asset.id, element);
                  else mediaRefs.current.delete(asset.id);
                }}
                src={asset.src}
                alt=""
                onLoad={requestDraw}
              />
            );
          }
          if (asset.kind === 'video') {
            return (
              <video
                key={asset.id}
                ref={element => {
                  if (element) mediaRefs.current.set(asset.id, element);
                  else mediaRefs.current.delete(asset.id);
                }}
                src={asset.src}
                preload="auto"
                playsInline
                onLoadedData={requestDraw}
                onSeeked={requestDraw}
              />
            );
          }
          return (
            <audio
              key={asset.id}
              ref={element => {
                if (element) mediaRefs.current.set(asset.id, element);
                else mediaRefs.current.delete(asset.id);
              }}
              src={asset.src}
              preload="auto"
              onLoadedData={requestDraw}
            />
          );
        })}
      </div>

      {exporting && (
        <div className="vd-export-overlay" role="status" aria-live="polite">
          <div className="vd-export-card">
            <div className="vd-export-mark"><EditrimIcon name="record" size={22} /></div>
            <h2>Exporting</h2>
            <p>WebM · {project.fps} fps</p>
            <div className="vd-export-progress"><i style={{ transform: `scaleX(${Math.max(0.01, exportProgress)})` }} /></div>
            <div className="vd-export-meta"><span>{Math.round(exportProgress * 100)}%</span><span>{formatTimecode(currentTime)} / {formatTimecode(duration)}</span></div>
            <button className="vd-ghost-btn" onClick={cancelExport}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
