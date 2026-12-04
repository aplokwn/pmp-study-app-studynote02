let allConcepts = [];
let weakSet = new Set(JSON.parse(localStorage.getItem('pmp_weak_points_v1') || '[]'));

let currentMode = 'match'; // 'match' | 'flash' | 'list'
let filterWeakOnly = false;

// Match Game State
let selectedTermEl = null;
let selectedDefEl = null;
let sessionMatched = 0;
let sessionMistakes = 0;

// Flashcard State
let flashIndex = 0;
let flashFlipped = false;

// 1. Fetch & Parse notes.md on startup
async function initApp() {
  try {
    const response = await fetch('notes.md');
    if (!response.ok) throw new Error('Could not load notes.md');
    const mdText = await response.text();
    parseMarkdown(mdText);
  } catch (err) {
    document.getElementById('poolStatus').innerText =
      '⚠️ Error loading notes.md. Host on GitHub Pages or use a local server (e.g., VS Code Live Server).';
  }
}

function parseMarkdown(md) {
  const lines = md.split('\n');
  let mainSection = '';
  let subSection = 'General';
  const categoryCounts = new Map();

  lines.forEach(line => {
    const trimmed = line.trim();

    // Track ## Main Heading and ### Sub Heading for clear Category names
    const h2Match = trimmed.match(/^##\s+(.+)/);
    if (h2Match) {
      mainSection = h2Match[1].replace(/\*\*/g, '').trim();
      subSection = mainSection;
      return;
    }
    const h3Match = trimmed.match(/^###\s+(.+)/);
    if (h3Match) {
      const sub = h3Match[1].replace(/\*\*/g, '').trim();
      subSection = mainSection ? `${mainSection} › ${sub}` : sub;
      return;
    }

    // Pattern 1: Bullet points "* **Term**: Definition"
    const bulletMatch = trimmed.match(/^[\*\-]\s+\*\*([^\*]+?)\*\*[:\s\-–]+(.+)/);
    if (bulletMatch) {
      const term = bulletMatch[1].replace(/:$/, '').trim();
      const def = bulletMatch[2].trim();
      addConceptItem(term, def, subSection, categoryCounts);
      return;
    }

    // Pattern 2: 2-Column Markdown Tables "| **Term** | Definition |"
    const tableMatch = trimmed.match(/^\|\s*\*\*([^\*\|]+?)\*\*\s*\|\s*([^\|]+?)\s*\|$/);
    if (tableMatch) {
      const term = tableMatch[1].trim();
      const def = tableMatch[2].trim();
      if (!def.includes('---')) {
        addConceptItem(term, def, subSection, categoryCounts);
      }
    }
  });

  // Populate Category Select Dropdown
  const select = document.getElementById('categorySelect');
  select.innerHTML = `<option value="ALL">All Categories (${allConcepts.length})</option>`;
  categoryCounts.forEach((count, cat) => {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = `${cat} (${count})`;
    select.appendChild(opt);
  });

  updateWeakCountUI();
  renderCurrentMode();
}

function addConceptItem(term, def, category, categoryCounts) {
  const id = term.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  if (!allConcepts.some(c => c.id === id)) {
    allConcepts.push({ id, term, def, category });
    categoryCounts.set(category, (categoryCounts.get(category) || 0) + 1);
  }
}

// Convert inline **bold** and *italic* inside definitions to HTML while leaving $...$ intact for KaTeX
function formatMarkdownInline(text) {
  return text
    .replace(/\*\*([^\*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^\*\$]+)\*/g, '<em>$1</em>');
}

// 2. Filtering Logic
function getFilteredPool() {
  const cat = document.getElementById('categorySelect').value;
  const query = document.getElementById('searchInput').value.trim().toLowerCase();

  return allConcepts.filter(item => {
    const matchCat = cat === 'ALL' || item.category === cat;
    const matchWeak = !filterWeakOnly || weakSet.has(item.id);
    const matchSearch =
      !query ||
      item.term.toLowerCase().includes(query) ||
      item.def.toLowerCase().includes(query);
    return matchCat && matchWeak && matchSearch;
  });
}

function onFilterChange() {
  flashIndex = 0;
  flashFlipped = false;
  renderCurrentMode();
}

function toggleWeakFilter() {
  filterWeakOnly = !filterWeakOnly;
  document.getElementById('weakFilterBtn').classList.toggle('active', filterWeakOnly);
  onFilterChange();
}

// 3. Weak-Point Bookmarking & Sync
function toggleStar(id, event) {
  if (event) event.stopPropagation();
  if (weakSet.has(id)) {
    weakSet.delete(id);
  } else {
    weakSet.add(id);
  }
  saveWeakPoints();
  updateWeakCountUI();

  document.querySelectorAll(`[data-star="${id}"]`).forEach(btn => {
    btn.classList.toggle('starred', weakSet.has(id));
  });
}

function saveWeakPoints() {
  localStorage.setItem('pmp_weak_points_v1', JSON.stringify([...weakSet]));
}

function updateWeakCountUI() {
  document.getElementById('weakCount').innerText = weakSet.size;
}

function exportWeakPoints() {
  const currentData = JSON.stringify([...weakSet]);
  const input = prompt(
    `★ Weak-Point Sync (PC <-> Mobile)\n\nCopy the code below to save your ${weakSet.size} weak points, OR paste a code from another device to import:`,
    currentData
  );
  if (input !== null && input.trim() !== currentData) {
    try {
      const parsed = JSON.parse(input.trim());
      if (Array.isArray(parsed)) {
        weakSet = new Set(parsed);
        saveWeakPoints();
        updateWeakCountUI();
        renderCurrentMode();
        alert(`✅ Synced ${weakSet.size} weak-point concepts!`);
      }
    } catch (e) {
      alert('⚠️ Invalid sync format. Please paste a valid JSON array.');
    }
  }
}

// 4. Mode Switching
function setMode(mode) {
  currentMode = mode;
  document.getElementById('tabMatch').classList.toggle('active', mode === 'match');
  document.getElementById('tabFlash').classList.toggle('active', mode === 'flash');
  document.getElementById('tabList').classList.toggle('active', mode === 'list');

  document.getElementById('batchSizeSelect').style.display = mode === 'match' ? '' : 'none';
  document.getElementById('newBatchBtn').style.display = mode === 'match' ? '' : 'none';
  document.getElementById('gameStats').style.display = mode === 'match' ? 'flex' : 'none';
  document.getElementById('searchInput').style.display = mode === 'list' ? '' : 'none';

  renderCurrentMode();
}

function renderCurrentMode() {
  if (currentMode === 'match') startMatchRound();
  else if (currentMode === 'flash') renderFlashcardMode();
  else renderListMode();
}

// 5. Mode A: Concept Matching Game
function startMatchRound() {
  selectedTermEl = null;
  selectedDefEl = null;
  const pool = getFilteredPool();
  const batchSize = parseInt(document.getElementById('batchSizeSelect').value, 10) || 6;

  document.getElementById('poolStatus').innerText = `Pool: ${pool.length} concepts available`;
  const area = document.getElementById('appArea');

  if (pool.length === 0) {
    area.innerHTML = `<div class="empty-msg">No concepts match your current filter. Try turning off "★ Weak Points" or selecting "All Categories".</div>`;
    return;
  }

  // Pick random batch
  const batch = [...pool].sort(() => Math.random() - 0.5).slice(0, batchSize);
  const terms = [...batch].sort(() => Math.random() - 0.5);
  const defs = [...batch].sort(() => Math.random() - 0.5);

  area.innerHTML = `
    <div class="match-grid">
      <div class="column">
        <div class="col-header">Concepts (Tap to select, ★ to mark weak)</div>
        ${terms.map(item => `
          <div class="match-card" data-type="term" data-id="${item.id}" onclick="onCardSelect(this)">
            <button class="star-btn ${weakSet.has(item.id) ? 'starred' : ''}"
                    data-star="${item.id}"
                    onclick="toggleStar('${item.id}', event)"
                    title="Mark/Unmark Weak Point">★</button>
            <strong>${formatMarkdownInline(item.term)}</strong>
          </div>
        `).join('')}
      </div>
      <div class="column">
        <div class="col-header">Definitions (Match to Concept)</div>
        ${defs.map(item => `
          <div class="match-card" data-type="def" data-id="${item.id}" onclick="onCardSelect(this)">
            ${formatMarkdownInline(item.def)}
          </div>
        `).join('')}
      </div>
    </div>
  `;
  renderMathFormula();
}

function onCardSelect(el) {
  const type = el.dataset.type;
  if (type === 'term') {
    document.querySelectorAll('.match-card[data-type="term"]').forEach(c => c.classList.remove('selected'));
    selectedTermEl = el;
    el.classList.add('selected');
  } else {
    document.querySelectorAll('.match-card[data-type="def"]').forEach(c => c.classList.remove('selected'));
    selectedDefEl = el;
    el.classList.add('selected');
  }

  if (selectedTermEl && selectedDefEl) {
    evaluateMatch();
  }
}

function evaluateMatch() {
  const termCard = selectedTermEl;
  const defCard = selectedDefEl;
  selectedTermEl = null;
  selectedDefEl = null;

  if (termCard.dataset.id === defCard.dataset.id) {
    termCard.classList.replace('selected', 'matched');
    defCard.classList.replace('selected', 'matched');
    sessionMatched++;
    document.getElementById('statMatched').innerText = sessionMatched;

    const remaining = document.querySelectorAll('.match-card:not(.matched)');
    if (remaining.length === 0) {
      setTimeout(() => startMatchRound(), 350);
    }
  } else {
    sessionMistakes++;
    document.getElementById('statMistakes').innerText = sessionMistakes;

    // Automatically star the missed concept as a Weak Point!
    const missedId = termCard.dataset.id;
    if (!weakSet.has(missedId)) {
      toggleStar(missedId, null);
    }

    termCard.classList.add('wrong');
    defCard.classList.add('wrong');
    setTimeout(() => {
      termCard.classList.remove('selected', 'wrong');
      defCard.classList.remove('selected', 'wrong');
    }, 450);
  }
}

// 6. Mode B: Flashcard Reviewer
function renderFlashcardMode() {
  const pool = getFilteredPool();
  document.getElementById('poolStatus').innerText =
    pool.length > 0 ? `Card ${flashIndex + 1} of ${pool.length}` : '0 Cards';
  const area = document.getElementById('appArea');

  if (pool.length === 0) {
    area.innerHTML = `<div class="empty-msg">No flashcards in this filter.</div>`;
    return;
  }

  if (flashIndex >= pool.length) flashIndex = 0;
  const item = pool[flashIndex];

  area.innerHTML = `
    <div class="flashcard-wrap">
      <div class="flashcard" onclick="flipFlashcard()">
        <span class="cat-badge">${item.category}</span>
        <div class="fc-label">${flashFlipped ? 'Definition (Tap to flip)' : 'Concept (Tap to reveal definition)'}</div>
        <div class="fc-content">
          ${flashFlipped ? formatMarkdownInline(item.def) : `<strong>${formatMarkdownInline(item.term)}</strong>`}
        </div>
      </div>
      <div class="flashcard-controls">
        <button onclick="prevFlashcard()">⬅️ Prev</button>
        <button onclick="flipFlashcard()" class="primary">🔄 Flip Card</button>
        <button class="weak-toggle ${weakSet.has(item.id) ? 'active' : ''}"
                onclick="toggleStar('${item.id}', event); renderFlashcardMode();">
          ★ ${weakSet.has(item.id) ? 'Marked Weak' : 'Mark Weak'}
        </button>
        <button onclick="nextFlashcard()">Next ➡️</button>
      </div>
    </div>
  `;
  renderMathFormula();
}

function flipFlashcard() {
  flashFlipped = !flashFlipped;
  renderFlashcardMode();
}
function nextFlashcard() {
  const pool = getFilteredPool();
  flashIndex = (flashIndex + 1) % pool.length;
  flashFlipped = false;
  renderFlashcardMode();
}
function prevFlashcard() {
  const pool = getFilteredPool();
  flashIndex = (flashIndex - 1 + pool.length) % pool.length;
  flashFlipped = false;
  renderFlashcardMode();
}

// 7. Mode C: Searchable Study List
function renderListMode() {
  const pool = getFilteredPool();
  document.getElementById('poolStatus').innerText = `Showing ${pool.length} concepts`;
  const area = document.getElementById('appArea');

  if (pool.length === 0) {
    area.innerHTML = `<div class="empty-msg">No matching concepts found.</div>`;
    return;
  }

  area.innerHTML = `
    <div class="review-list">
      ${pool.map(item => `
        <div class="review-item ${weakSet.has(item.id) ? 'is-weak' : ''}">
          <button class="star-btn ${weakSet.has(item.id) ? 'starred' : ''}"
                  data-star="${item.id}"
                  onclick="toggleStar('${item.id}', event)"
                  title="Mark/Unmark Weak Point">★</button>
          <span class="cat-badge">${item.category}</span>
          <div class="review-term">${formatMarkdownInline(item.term)}</div>
          <div>${formatMarkdownInline(item.def)}</div>
        </div>
      `).join('')}
    </div>
  `;
  renderMathFormula();
}

function renderMathFormula() {
  if (window.renderMathInElement) {
    renderMathInElement(document.getElementById('appArea'), {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '$', right: '$', display: false }
      ]
    });
  }
}

window.addEventListener('DOMContentLoaded', initApp);
