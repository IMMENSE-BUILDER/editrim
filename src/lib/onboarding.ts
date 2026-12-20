import type { Design } from './types';
import type { EditrimIconName } from '../components/EditrimIcon';

export type GuideStep = { target: string; title: string; body: string; tip: string };
export type WorkMode = 'presentation' | 'social' | 'document' | 'whiteboard' | 'sheet' | 'website' | 'print' | 'design' | 'storyboard' | 'photo' | 'video';
export type GuideId = WorkMode | 'dashboard';
export type GuideProgress = { status: 'started' | 'dismissed' | 'complete'; step: number };
export const GUIDE_STORAGE_KEY = 'editrim.onboarding.v1';
const sessionProgress: Partial<Record<GuideId, GuideProgress>> = {};

export const WORK_MODES: { id: WorkMode; label: string; icon: EditrimIconName; description: string; outcome: string }[] = [
  { id: 'presentation', label: 'Presentations & slides', icon: 'present', description: 'A pitch, a lesson, a story worth presenting.', outcome: 'Build a slide deck, add speaker notes, then present or download a PDF.' },
  { id: 'social', label: 'Social posts & carousels', icon: 'social', description: 'Scroll-stopping posts, stories and swipeable slides.', outcome: 'Design a post, build a consistent series and export images for your feed.' },
  { id: 'document', label: 'Documents', icon: 'doc', description: 'Give your ideas a clear, readable home.', outcome: 'Shape headings and body copy, add pages and download your document as a PDF.' },
  { id: 'whiteboard', label: 'Whiteboards', icon: 'board', description: 'Room for ideas before they become a plan.', outcome: 'Capture ideas with sticky notes, draw connections and arrange your board.' },
  { id: 'sheet', label: 'Sheets', icon: 'sheet', description: 'Make numbers and plans easier to read.', outcome: 'Edit table cells and formulas, style your table and export a visual report.' },
  { id: 'website', label: 'Websites', icon: 'website', description: 'A landing page, designed your way.', outcome: 'Lay out your page, add links, preview it and download HTML.' },
  { id: 'print', label: 'Print designs', icon: 'print', description: 'Posters, cards and the things you can hold.', outcome: 'Design with margins and bleed, then download a print-ready PDF.' },
  { id: 'design', label: 'Design & branding', icon: 'palette', description: 'Logos, artwork and your next visual identity.', outcome: 'Combine type, shapes and your brand palette, then export your artwork.' },
  { id: 'storyboard', label: 'Storyboards', icon: 'film', description: 'Plan the shots before you press record.', outcome: 'Lay out a shot list as canvas pages. For playable clips, use Video Studio.' },
  { id: 'photo', label: 'Photo editing', icon: 'photo', description: 'A better crop, a new mood, a finishing touch.', outcome: 'Import a photo, adjust its look, compare the original and export an image.' },
  { id: 'video', label: 'Video Studio', icon: 'video', description: 'From your first clip to the final cut.', outcome: 'Import media, arrange and trim clips on tracks, then export your video.' },
];

const step = (target: string, title: string, body: string, tip: string): GuideStep => ({ target, title, body, tip });
const canvas = (title: string, body: string, tip = 'Double-click text to edit it. Drag a corner to resize.'): GuideStep => step('canvas', title, body, tip);
const tools = (title: string, body: string): GuideStep => step('tools', title, body, 'Open a tool from the rail when you finish this guide.');
const pages = (title: string, body: string): GuideStep => step('pages', title, body, 'Use Add page for a new page. Page options can duplicate a page or move it left or right.');
const download = (body: string): GuideStep => step('download', 'Ready to take it with you', body, 'Your work autosaves in this browser. Download a copy to keep it elsewhere.');

export const GUIDES: Record<GuideId, GuideStep[]> = {
  dashboard: [
    step('search', 'One search, every starting point', 'Find templates or your saved designs. Use the tabs to narrow your search; AI Studio is opt-in.', 'Press / to jump to search.'),
    step('categories', 'Choose the work you want to do', 'Start a presentation, doc, whiteboard, photo, video, sheet or website. Each workspace has its own guide.', 'Pick a workflow on the Getting started page for a tailored introduction.'),
    step('navigation', 'Your studio, organised', 'Home is for starting. Projects brings you back to saved designs. Explore templates and your brand kit from this rail.', 'Designs stay in this browser, not in a cloud account.'),
    step('help', 'A guide whenever you need one', 'Reopen Getting started from Help. Canvas guides remember progress separately for each kind of work.', 'You can skip any guide and replay it later.'),
  ],
  presentation: [
    canvas('Start with your opening slide', 'Keep one main idea on each slide. Select text or an image to refine it on the canvas.'),
    tools('Build a consistent deck', 'Use Templates for layouts, Text for headlines and Uploads for your images. Reuse your colours from Brand.'),
    pages('Shape your slide story', 'Add, duplicate and reorder slides here. Open Notes for speaker notes and use the timer to rehearse.'),
    step('present', 'Rehearse, present, share', 'Use Present to play your slides. Download a multi-page PDF when you need a portable deck.', 'Presentations and slide decks use this workspace; PPTX export is not available.'),
  ],
  social: [
    canvas('Make the first frame count', 'Start with a clear headline and a strong visual. Keep important content away from the edges.'),
    tools('Give your posts a signature', 'Use Text, Elements and Uploads to build the post. Brand keeps colours and fonts consistent across a campaign.'),
    pages('Turn one post into a series', 'Add pages for carousel slides or story frames. Keep the same visual rhythm from one page to the next.'),
    download('Choose PNG or JPG for a post. For a carousel, export each page as an image for uploading to your social app.'),
  ],
  document: [
    canvas('Give your words a hierarchy', 'Double-click a text block to write. Use distinct headings and readable body copy, with enough room between sections.'),
    tools('Build a readable page', 'Use Text for sections, Elements for tables and Uploads for illustrations. Select a layer to adjust its typography.'),
    pages('Let your document grow', 'Add a page for the next section. Duplicate a page to keep its layout and edit the copy.'),
    download('Choose PDF and include all the pages you need. This is a visual document canvas, not a flowing word processor.'),
  ],
  whiteboard: [
    canvas('Make room for the messy part', 'Move ideas into clusters on the board. Zoom out to see the big picture; zoom in to work on a detail.', 'Hold Space and drag to pan around the board.'),
    tools('Capture and connect ideas', 'Use Elements for sticky notes and connectors, Text for labels and Draw for freehand marks.'),
    pages('Separate ideas into boards', 'Use more pages for a second brainstorm, a decision map or the next planning session.'),
    download('Save a PNG of a board or a PDF of several boards. Your local whiteboard does not have live multiplayer.'),
  ],
  sheet: [
    canvas('Start with the table', 'If your canvas is empty, open Elements and choose a table from Tables. Double-click a cell to enter a label, number or formula, and give each column a heading.', 'Try a formula such as =SUM(B2:E2) in a total cell.'),
    tools('Make your data readable', 'Select the table to change rows, columns and styling. Elements can add another table or a chart to your report.'),
    pages('Build a visual report', 'Use another page for a summary or a second table. Keep related information together.'),
    download('Export a PDF or image of the table layout. This canvas does not export an Excel workbook.'),
  ],
  website: [
    canvas('Design your first impression', 'Start with a headline, supporting text and a clear call to action. Arrange sections down the page.'),
    tools('Add the content and links', 'Use Text, Uploads and Elements to build sections. Select an element to add a link in its properties.'),
    step('preview', 'Try the page before exporting', 'Open Preview to inspect your website design and its links before you download it.', 'Check that your main call to action goes to the right place.'),
    download('Choose HTML for a website file. Downloading does not publish the page or set up hosting.'),
  ],
  print: [
    canvas('Start with the finished size', 'Arrange your poster, flyer or card at its intended size. Keep small text legible and give it breathing room.'),
    step('view', 'Keep important details inside the trim', 'Open View for margins and print bleed. Let backgrounds extend to the edges and keep text inside the safe area.', 'Check your printer’s size and bleed requirements before ordering.'),
    pages('Design both sides', 'Add a page for the back of a card or the next page of a brochure. Keep orientation and style consistent.'),
    download('Choose PDF and its print options for bleed and crop marks. Review the exported PDF before sending it to a printer.'),
  ],
  design: [
    canvas('Start with one strong idea', 'Arrange type, images and shapes on your canvas. Select a layer to fine-tune its appearance.'),
    tools('Make it feel like your brand', 'Use Elements for shapes, Text for a wordmark and Brand for reusable colours and fonts.'),
    pages('Explore another direction', 'Duplicate a page to try a variation without losing the original. Undo and redo let you experiment safely.'),
    download('Choose an image, SVG or PDF to suit the job. Transparent PNG is useful for logos and overlays.'),
  ],
  storyboard: [
    canvas('Plan the shot, not the playback', 'Use the canvas to describe framing, action and timing. These are storyboard pages, not playable video clips.'),
    tools('Sketch the scene', 'Use Uploads for reference images, Text for shot descriptions and Elements for framing shapes.'),
    pages('Put your shots in order', 'Add a page for each shot, then use page options to arrange the sequence. Include timing and production notes in your layout.'),
    download('Export a PDF shot list. To assemble and play actual media, return to the dashboard and open Video Studio.'),
  ],
  photo: [
    step('photo-import', 'Bring in your photo', 'Continue with your current photo, or use Import to replace it. Export previous edits first: importing a photo replaces this session’s image and adjustments.', 'Choose a photo from your device; no upload to a cloud editor is needed.'),
    step('photo-tools', 'Find the right framing and mood', 'Use the tool rail for adjustments, filters, crop and text. These tools become available after importing a photo.', 'Start with the crop, then make small changes to exposure and colour.'),
    step('photo-compare', 'Keep the original in view', 'Hold Compare to see your source photo. Undo and redo let you back out of an experiment.', 'Compare becomes available after you import a photo.'),
    step('photo-export', 'Export your finished image', 'Choose PNG, JPG or WebP, then set the size and quality in Export.', 'Export makes a new image; it does not overwrite the file on your device.'),
  ],
  video: [
    step('video-import', 'Bring your story into the studio', 'Import video, audio and images. Add media from the library to your timeline.', 'Your media stays local to this browser.'),
    step('video-timeline', 'Build the sequence', 'Arrange clips on tracks. Drag clip edges to trim and use Split to cut at the playhead.', 'Video, audio and text have their own tracks.'),
    step('video-preview', 'Watch, listen, refine', 'Play the preview to check timing and sound. Select a clip to adjust its speed, look and other properties.', 'Use the play controls below the preview to review your cut.'),
    step('video-export', 'Export the final cut', 'Use Export when your sequence is ready. Keep this tab open while the video is being rendered.', 'Preview the result before sharing it.'),
  ],
};

export function workModeForDesign(design: Pick<Design, 'category'>): WorkMode {
  const category = design.category.toLowerCase();
  if (/presentation|keynote|slides|ppt/.test(category)) return 'presentation';
  if (/whiteboard/.test(category)) return 'whiteboard';
  if (/sheet/.test(category)) return 'sheet';
  if (/website/.test(category)) return 'website';
  if (/doc|editorial|newsletter|contract|proposal/.test(category)) return 'document';
  if (/video|storyboard/.test(category)) return 'storyboard';
  if (/social|instagram|story|carousel|youtube|pinterest|facebook|twitter|linkedin|threads|bluesky|^x\s/.test(category)) return 'social';
  if (/print|poster|flyer|card|resume|menu|invitation|certificate|invoice|letterhead|brochure|\bbook\b|magazine|\bletter\b/.test(category)) return 'print';
  return 'design';
}

export function readGuideProgress(id: GuideId): GuideProgress | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(GUIDE_STORAGE_KEY) || '{}')?.[id];
    if (value && ['started', 'dismissed', 'complete'].includes(value.status) && Number.isInteger(value.step) && value.step >= 0 && value.step < GUIDES[id].length) return value;
  } catch { /* Storage may be blocked or contain an older value. */ }
  return sessionProgress[id];
}

export function saveGuideProgress(id: GuideId, progress: GuideProgress) {
  sessionProgress[id] = progress;
  try {
    const stored = JSON.parse(localStorage.getItem(GUIDE_STORAGE_KEY) || '{}');
    localStorage.setItem(GUIDE_STORAGE_KEY, JSON.stringify({ ...(stored && typeof stored === 'object' ? stored : {}), [id]: progress }));
  } catch { /* A guide must remain usable if persistence is unavailable. */ }
}
