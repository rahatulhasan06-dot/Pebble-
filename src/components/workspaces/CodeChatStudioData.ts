import { ProjectFileItem } from '@/lib/coding-agent/project-files';

export interface StudioModeOption {
  id: 'Default' | 'Plan' | 'Bug Fix' | 'Build';
  shortHeader: string;
  buttonLabel: string;
  title: string;
  desc: string;
  description?: string;
  isMax?: boolean;
  noticeText?: string;
}

export const STUDIO_MODE_OPTIONS: readonly StudioModeOption[] = [
  {
    id: 'Default',
    shortHeader: 'DEFAULT',
    buttonLabel: 'Default',
    title: 'Default mode',
    desc: 'Make changes right away',
    description: 'Make changes right away',
  },
  {
    id: 'Plan',
    shortHeader: 'PLAN',
    buttonLabel: 'Plan',
    title: 'Plan mode',
    desc: 'Create a plan before making changes',
    description: 'Create a plan before making changes',
  },
  {
    id: 'Bug Fix',
    shortHeader: 'BUG FIX',
    buttonLabel: 'Bug Fix',
    title: 'Bug Fix mode',
    desc: 'Diagnose root causes and fix bugs or UI issues',
    description: 'Diagnose root causes and fix bugs or UI issues',
  },
  {
    id: 'Build',
    shortHeader: '✦ BUILD',
    buttonLabel: 'Build',
    title: 'Build mode',
    desc: 'Max autonomous multi-step app builder and verification',
    description: 'Max autonomous multi-step app builder and verification',
    isMax: true,
    noticeText:
      'Build mode (Max) runs up to 20 autonomous steps for full app builds',
  },
] as const;

export interface StudioTipCardItem {
  id: string;
  title: string;
  description: string;
  promptToAdd: string;
  category: string;
}

export const STUDIO_PREVIEW_TIPS: readonly StudioTipCardItem[] = [
  {
    id: 'tip-search',
    title: 'Implement a search function',
    description:
      'Enable users to easily find content within the app by implementing a search bar with instant filtering.',
    promptToAdd:
      'Implement a search bar at the top of the app that filters items in real time as the user types.',
    category: 'Feature',
  },
  {
    id: 'tip-gallery',
    title: 'Explore the App Gallery',
    description:
      'Kickstart your project by exploring starter layouts, interactive dashboards, and responsive templates.',
    promptToAdd:
      'Add an interactive template gallery section with category filters and preview cards.',
    category: 'Discovery',
  },
  {
    id: 'tip-stats',
    title: 'Add Project Stats & Charts',
    description:
      'Give users clear visual feedback with summary KPI cards and interactive progress indicators.',
    promptToAdd:
      'Add a project statistics header with completion rate, active items count, and visual progress bars.',
    category: 'Analytics',
  },
  {
    id: 'tip-export',
    title: 'Export & Backup Data',
    description:
      'Let users download their work as JSON or CSV so nothing is ever lost across sessions.',
    promptToAdd:
      'Add an Export button that downloads the current application data as a clean JSON or CSV file.',
    category: 'Utility',
  },
] as const;

export interface StudioSuggestionItem {
  id: string;
  title: string;
  prompt: string;
  badge: string;
  mode?: string;
}

export const STUDIO_CHAT_SUGGESTIONS: readonly StudioSuggestionItem[] = [
  {
    id: 'sug-stats',
    title: 'Add Project Stats',
    prompt:
      'Add a Project Stats summary bar showing total items, completed tasks, and activity progress.',
    badge: 'Stats',
    mode: 'Default',
  },
  {
    id: 'sug-search',
    title: 'Implement a search function',
    prompt:
      'Add a real-time search and category filter bar so users can quickly find any item.',
    badge: 'Search',
    mode: 'Default',
  },
  {
    id: 'sug-theme',
    title: 'Add Dark / Warm Apricot Toggle',
    prompt:
      'Add a smooth theme switcher toggle in the header that switches between Warm Apricot light mode and Espresso dark mode.',
    badge: 'Theme',
    mode: 'Default',
  },
  {
    id: 'sug-export',
    title: 'Add CSV & JSON Export',
    prompt:
      'Add a 1-click export modal allowing users to copy or download their data in CSV and JSON formats.',
    badge: 'Export',
    mode: 'Default',
  },
] as const;

export interface StudioIntegrationItem {
  id: string;
  name: string;
  description: string;
  category: 'Workspace' | 'Database & Cloud' | 'Maps & Auth';
  badgeText: string;
  badgeBg: string;
  badgeColor: string;
}

export const STUDIO_INTEGRATIONS_CATALOG: readonly StudioIntegrationItem[] = [
  {
    id: 'google-drive',
    name: 'Google Drive',
    description:
      'Connect Google Drive to read, search, create, or organize files in the user’s Drive.',
    category: 'Workspace',
    badgeText: 'GD',
    badgeBg: '#E6F4EC',
    badgeColor: '#2E6F4E',
  },
  {
    id: 'google-sheets',
    name: 'Google Sheets',
    description:
      'Connect Google Sheets to read, write, or analyze spreadsheet data in the user’s account.',
    category: 'Workspace',
    badgeText: 'GS',
    badgeBg: '#E6F4EC',
    badgeColor: '#2E6F4E',
  },
  {
    id: 'gmail',
    name: 'Gmail',
    description:
      'Connect Gmail to read, search, draft, or send emails on behalf of the user.',
    category: 'Workspace',
    badgeText: 'GM',
    badgeBg: '#FBEAE5',
    badgeColor: '#A84436',
  },
  {
    id: 'google-calendar',
    name: 'Google Calendar',
    description:
      'Connect Google Calendar to view events, check availability, or schedule meetings.',
    category: 'Workspace',
    badgeText: 'GC',
    badgeBg: '#FFF0E5',
    badgeColor: '#DF6842',
  },
  {
    id: 'google-docs',
    name: 'Google Docs',
    description:
      'Connect Google Docs to read, create, or edit documents in the user’s account.',
    category: 'Workspace',
    badgeText: 'DO',
    badgeBg: '#FFE1D0',
    badgeColor: '#783D28',
  },
  {
    id: 'google-slides',
    name: 'Google Slides',
    description:
      'Connect Google Slides to read, create, or update presentations.',
    category: 'Workspace',
    badgeText: 'SL',
    badgeBg: '#FFF0E5',
    badgeColor: '#A9532F',
  },
  {
    id: 'google-tasks',
    name: 'Google Tasks',
    description:
      'Connect Google Tasks to read, create, or complete to-do items across lists.',
    category: 'Workspace',
    badgeText: 'GT',
    badgeBg: '#E6F4EC',
    badgeColor: '#2E6F4E',
  },
  {
    id: 'google-picker',
    name: 'Google Picker',
    description:
      'Let users select files and folders from their Google Drive with an embedded file picker.',
    category: 'Workspace',
    badgeText: 'GP',
    badgeBg: '#FFF0E5',
    badgeColor: '#783D28',
  },
  {
    id: 'google-classroom',
    name: 'Google Classroom',
    description:
      'Connect Google Classroom to manage courses, rosters, and coursework assignments.',
    category: 'Workspace',
    badgeText: 'CL',
    badgeBg: '#E6F4EC',
    badgeColor: '#2E6F4E',
  },
  {
    id: 'firebase-firestore',
    name: 'Firebase Firestore & Auth',
    description:
      'Provision a NoSQL Firestore database, security rules, and user authentication.',
    category: 'Database & Cloud',
    badgeText: 'FB',
    badgeBg: '#FFE1D0',
    badgeColor: '#DF6842',
  },
  {
    id: 'cloud-sql',
    name: 'Cloud SQL',
    description:
      'Provision a relational PostgreSQL database with Drizzle ORM and schema management.',
    category: 'Database & Cloud',
    badgeText: 'SQL',
    badgeBg: '#FFF0E5',
    badgeColor: '#783D28',
  },
  {
    id: 'google-maps',
    name: 'Google Maps Platform',
    description:
      'Embed interactive maps, Places search, geocoding, routes, and 3D views.',
    category: 'Maps & Auth',
    badgeText: 'MP',
    badgeBg: '#E6F4EC',
    badgeColor: '#2E6F4E',
  },
  {
    id: 'oauth-manual',
    name: 'Enable OAuth manually',
    description:
      'Configure custom OAuth 2.0 scopes and client credentials for external APIs.',
    category: 'Maps & Auth',
    badgeText: 'OA',
    badgeBg: '#F3E6DE',
    badgeColor: '#30251F',
  },
] as const;

export const STUDIO_SETTINGS_TABS = [
  { id: 'chat', label: 'Chat' },
  { id: 'share', label: 'Share' },
  { id: 'publish', label: 'Publish' },
  { id: 'versions', label: 'Versions' },
  { id: 'github', label: 'GitHub' },
  { id: 'integrations', label: 'Integrations' },
  { id: 'secrets', label: 'Secrets' },
] as const;

export type StudioSettingsTabId = (typeof STUDIO_SETTINGS_TABS)[number]['id'];

export function buildInstantStarterFilesForPrompt(
  promptText: string,
  _stack?: string
): ProjectFileItem[] {
  const cleanTitle =
    promptText.trim().length > 2 && promptText.trim().length <= 42
      ? promptText.trim()
      : 'Studio App';

  return [
    {
      path: 'metadata.json',
      content: JSON.stringify(
        {
          name: cleanTitle,
          description: `Interactive web application generated from prompt: ${promptText.trim()}`,
          requestFramePermissions: [],
        },
        null,
        2
      ),
    },
    {
      path: 'index.html',
      content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${cleanTitle}</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <div id="app">
    <header class="hero">
      <span class="badge">✦ Built with Pebble Studio</span>
      <h1>${cleanTitle}</h1>
      <p>Interactive workspace ready. Use the controls below or ask in Chat to add new features.</p>
    </header>
    <main class="card-grid">
      <section class="card">
        <h2>Quick Counter</h2>
        <p class="stat" id="counter-val">0</p>
        <div class="btn-row">
          <button id="dec-btn" type="button">-1</button>
          <button id="inc-btn" type="button">+1</button>
        </div>
      </section>
      <section class="card">
        <h2>Quick Notes</h2>
        <div class="input-row">
          <input id="note-input" type="text" placeholder="Add a project note..." />
          <button id="add-note-btn" type="button">Add</button>
        </div>
        <ul id="note-list"></ul>
      </section>
    </main>
  </div>
  <script src="src/App.tsx"></script>
</body>
</html>`,
    },
    {
      path: 'styles.css',
      content: `* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  font-family: system-ui, -apple-system, sans-serif;
  background: #FFF8F3;
  color: #30251F;
  padding: 28px 20px;
}
#app { max-width: 760px; margin: 0 auto; }
.hero {
  background: #FFFFFF;
  border: 1px solid #F0DED2;
  border-radius: 20px;
  padding: 24px;
  margin-bottom: 20px;
}
.badge {
  display: inline-block;
  background: #FFE1D0;
  color: #783D28;
  font-size: 12px;
  font-weight: 700;
  padding: 4px 10px;
  border-radius: 999px;
  margin-bottom: 10px;
}
h1 { font-size: 24px; margin-bottom: 6px; }
.hero p { color: #7A6459; font-size: 14px; line-height: 1.5; }
.card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 16px;
}
.card {
  background: #FFFFFF;
  border: 1px solid #F0DED2;
  border-radius: 18px;
  padding: 20px;
}
.card h2 { font-size: 16px; margin-bottom: 12px; }
.stat { font-size: 36px; font-weight: 800; color: #DF6842; margin-bottom: 12px; }
.btn-row, .input-row { display: flex; gap: 8px; }
button {
  background: #F47F55;
  color: #30251F;
  border: none;
  border-radius: 10px;
  padding: 8px 16px;
  font-weight: 600;
  cursor: pointer;
}
button:hover { background: #DF6842; }
input {
  flex: 1;
  border: 1px solid #E5CFC0;
  border-radius: 10px;
  padding: 8px 12px;
  background: #FFF8F3;
  color: #30251F;
}
ul { list-style: none; margin-top: 12px; display: grid; gap: 6px; }
li {
  padding: 8px 10px;
  background: #FFF8F3;
  border: 1px solid #F0DED2;
  border-radius: 8px;
  font-size: 13px;
}`,
    },
    {
      path: 'src/App.tsx',
      content: `// filepath: src/App.tsx
let count = 0;
const counterEl = document.getElementById('counter-val');
const incBtn = document.getElementById('inc-btn');
const decBtn = document.getElementById('dec-btn');
const noteInput = document.getElementById('note-input');
const addNoteBtn = document.getElementById('add-note-btn');
const noteList = document.getElementById('note-list');

if (incBtn && counterEl) {
  incBtn.addEventListener('click', () => {
    count += 1;
    counterEl.textContent = String(count);
  });
}
if (decBtn && counterEl) {
  decBtn.addEventListener('click', () => {
    count -= 1;
    counterEl.textContent = String(count);
  });
}
if (addNoteBtn && noteInput && noteList) {
  addNoteBtn.addEventListener('click', () => {
    const val = noteInput.value.trim();
    if (!val) return;
    const li = document.createElement('li');
    li.textContent = val;
    noteList.appendChild(li);
    noteInput.value = '';
  });
}
`,
    },
  ];
}
