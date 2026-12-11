const CATEGORIES = {
  Pemasukan: ['Gaji', 'Rezeki', 'Pendapatan Lainnya'],
  Pengeluaran: [
    'Shodaqoh', 'Tabungan', 'Jajan', 'Makan', 'Beli Pakaian',
    'Bensin', 'Token Listrik', 'Belanja Dapur/Kamar mandi', 'Pengeluaran Lainnya'
  ]
};

const FUNDS = ['Cash', 'BRI', 'QRIS', 'Lainnya'];
const STORAGE_KEYS = {
  URL: 'finapp_script_url',
  PIN: 'finapp_pin',
  CACHE: 'finapp_tx_cache'
};

let state = {
  transactions: [],
  period: 'month',
  activeTab: 'dashboard',
  formType: 'Pengeluaran',
  formCategory: 'Makan',
  formFund: 'Cash',
  deleteTarget: null,
  charts: {}
};

// Formatters
const formatRp = (num) => 'Rp ' + Math.round(Number(num) || 0).toLocaleString('id-ID');

const getTodayIso = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

function showToast(msg, type = 'success') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = `toast ${type}`;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 3200);
}

function setLoading(show) {
  document.getElementById('loadingOverlay').classList.toggle('hidden', !show);
}

function getConfig() {
  return {
    url: localStorage.getItem(STORAGE_KEYS.URL) || '',
    pin: localStorage.getItem(STORAGE_KEYS.PIN) || ''
  };
}

// Init
document.addEventListener('DOMContentLoaded', () => {
  registerSW();
  bindEvents();

  const { url, pin } = getConfig();
  if (!url || !pin) {
    document.getElementById('setupScreen').classList.remove('hidden');
  } else {
    document.getElementById('appShell').classList.remove('hidden');
    document.getElementById('settingsUrl').value = url;
    document.getElementById('settingsPin').value = pin;
    loadFromCache();
    fetchTransactions();
  }
});

function registerSW() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

function loadFromCache() {
  try {
    const cached = JSON.parse(localStorage.getItem(STORAGE_KEYS.CACHE) || '[]');
    if (Array.isArray(cached) && cached.length) {
      state.transactions = cached;
      renderAll();
    }
  } catch (e) {}
}

async function fetchTransactions() {
  const { url, pin } = getConfig();
  if (!url || !pin) return;

  const statusEl = document.getElementById('syncStatus');
  statusEl.textContent = 'Menyinkronkan...';

  try {
    const res = await fetch(`${url}?pin=${encodeURIComponent(pin)}`);
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || 'Gagal memuat data');

    state.transactions = (json.data || []).sort((a, b) => (b.tanggalIso || '').localeCompare(a.tanggalIso || ''));
    localStorage.setItem(STORAGE_KEYS.CACHE, JSON.stringify(state.transactions));
    statusEl.textContent = `Tersinkron (${new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })})`;
    renderAll();
  } catch (err) {
    statusEl.textContent = 'Mode offline / gagal sinkron';
    showToast(err.message, 'error');
  }
}

async function sendMutation(payload) {
  const { url, pin } = getConfig();
  setLoading(true);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...payload, pin })
    });
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || 'Gagal menyimpan');
    await fetchTransactions();
    return true;
  } catch (err) {
    showToast(err.message, 'error');
    return false;
  } finally {
    setLoading(false);
  }
}

// Date Range Helpers
function getPeriodBounds(period) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const toIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  if (period === 'today') {
    const s = toIso(today);
    const prev = new Date(today);
    prev.setDate(prev.getDate() - 1);
    const p = toIso(prev);
    return { start: s, end: s, prevStart: p, prevEnd: p };
  }

  if (period === 'week') {
    const day = today.getDay() === 0 ? 6 : today.getDay() - 1;
    const start = new Date(today);
    start.setDate(today.getDate() - day);
    const prevEnd = new Date(start);
    prevEnd.setDate(prevEnd.getDate() - 1);
    const prevStart = new Date(prevEnd);
    prevStart.setDate(prevStart.getDate() - 6);
    return { start: toIso(start), end: toIso(today), prevStart: toIso(prevStart), prevEnd: toIso(prevEnd) };
  }

  if (period === 'month') {
    const start = new Date(today.getFullYear(), today.getMonth(), 1);
    const prevStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const prevEnd = new Date(today.getFullYear(), today.getMonth(), 0);
    return { start: toIso(start), end: toIso(today), prevStart: toIso(prevStart), prevEnd: toIso(prevEnd) };
  }

  const start = document.getElementById('customStartDate').value || getTodayIso();
  const end = document.getElementById('customEndDate').value || getTodayIso();
  return { start, end, prevStart: null, prevEnd: null };
}

function filterByRange(list, start, end) {
  return list.filter(tx => tx.tanggalIso && tx.tanggalIso >= start && tx.tanggalIso <= end);
}

// Render All
function renderAll() {
  populateHistoryCategoryFilter();
  renderDashboard();
  renderHistory();
  if (state.activeTab === 'analytics') renderCharts();
}

function renderDashboard() {
  const bounds = getPeriodBounds(state.period);
  const list = filterByRange(state.transactions, bounds.start, bounds.end);

  let income = 0, expense = 0;
  const incByCat = {};
  const expByCat = {};

  list.forEach(tx => {
    if (tx.type === 'Pemasukan') {
      income += tx.nominal;
      incByCat[tx.kategori] = (incByCat[tx.kategori] || 0) + tx.nominal;
    } else {
      expense += tx.nominal;
      expByCat[tx.kategori] = (expByCat[tx.kategori] || 0) + tx.nominal;
    }
  });

  document.getElementById('netBalanceValue').textContent = formatRp(income - expense);
  document.getElementById('totalIncomeValue').textContent = formatRp(income);
  document.getElementById('totalExpenseValue').textContent = formatRp(expense);

  // Insights
  const topExp = Object.entries(expByCat).sort((a, b) => b[1] - a[1])[0];
  document.getElementById('insightTopCategory').textContent = topExp ? topExp[0] : '-';
  document.getElementById('insightTopAmount').textContent = topExp ? formatRp(topExp[1]) : 'Rp 0';

  const startD = new Date(bounds.start);
  const endD = new Date(bounds.end);
  const days = Math.max(1, Math.round((endD - startD) / 86400000) + 1);
  document.getElementById('insightDailyAvg').textContent = formatRp(expense / days);
  document.getElementById('insightDaysCount').textContent = `${days} hari`;

  const compEl = document.getElementById('insightComparison');
  if (bounds.prevStart && bounds.prevEnd) {
    const prevList = filterByRange(state.transactions, bounds.prevStart, bounds.prevEnd);
    const prevExp = prevList.filter(t => t.type === 'Pengeluaran').reduce((s, t) => s + t.nominal, 0);
    if (prevExp === 0) {
      compEl.textContent = expense > 0 ? 'Pengeluaran periode sebelumnya Rp 0' : 'Belum ada transaksi pembanding';
    } else {
      const diffPct = Math.round(((expense - prevExp) / prevExp) * 100);
      const arrow = diffPct > 0 ? 'Naik' : 'Turun';
      compEl.textContent = `${arrow} ${Math.abs(diffPct)}% dibanding periode sebelumnya (${formatRp(prevExp)})`;
    }
  } else {
    compEl.textContent = 'Filter custom aktif';
  }

  // Category Summaries
  renderCategorySummary('incomeCategorySummary', incByCat, CATEGORIES.Pemasukan);
  renderCategorySummary('expenseCategorySummary', expByCat, CATEGORIES.Pengeluaran);

  // Recent 5
  renderTxList('recentTransactionsList', list.slice(0, 5));
}

function renderCategorySummary(elId, dataMap, orderedCats) {
  const container = document.getElementById(elId);
  const rows = orderedCats
    .map(cat => ({ cat, total: dataMap[cat] || 0 }))
    .filter(r => r.total > 0);

  if (!rows.length) {
    container.innerHTML = '<div class="muted-text" style="font-size:12px;">Belum ada transaksi</div>';
    return;
  }

  container.innerHTML = rows.map(r => `
    <div class="cat-sum-row">
      <span>${r.cat}</span>
      <strong>${formatRp(r.total)}</strong>
    </div>
  `).join('');
}

function renderTxList(containerId, items) {
  const el = document.getElementById(containerId);
  if (!items.length) {
    el.innerHTML = '<div class="glass-card empty-state">Belum ada transaksi pada periode ini. Ketuk tombol + untuk mencatat.</div>';
    return;
  }

  el.innerHTML = items.map(tx => `
    <div class="glass-card tx-item">
      <div class="tx-left">
        <div class="tx-cat">${escapeHtml(tx.kategori)}</div>
        <div class="tx-meta">${tx.tanggal} • ${escapeHtml(tx.jenisDana)}${tx.detail ? ' • ' + escapeHtml(tx.detail) : ''}</div>
      </div>
      <div class="tx-right">
        <div class="tx-amount ${tx.type === 'Pemasukan' ? 'income' : 'expense'}">
          ${tx.type === 'Pemasukan' ? '+' : '-'}${formatRp(tx.nominal)}
        </div>
        <div class="tx-actions">
          <button class="mini-action-btn" onclick="openEditModal('${tx.id}')">Edit</button>
          <button class="mini-action-btn delete" onclick="askDelete('${tx.id}')">Hapus</button>
        </div>
      </div>
    </div>
  `).join('');
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

// History Tab
function populateHistoryCategoryFilter() {
  const select = document.getElementById('filterCategory');
  const current = select.value;
  const allCats = [...CATEGORIES.Pemasukan, ...CATEGORIES.Pengeluaran];
  select.innerHTML = '<option value="ALL">Semua Kategori</option>' +
    allCats.map(c => `<option value="${c}">${c}</option>`).join('');
  if (allCats.includes(current)) select.value = current;
}

function renderHistory() {
  const q = document.getElementById('searchInput').value.trim().toLowerCase();
  const type = document.getElementById('filterType').value;
  const cat = document.getElementById('filterCategory').value;
  const start = document.getElementById('historyStartDate').value;
  const end = document.getElementById('historyEndDate').value;

  const filtered = state.transactions.filter(tx => {
    if (type !== 'ALL' && tx.type !== type) return false;
    if (cat !== 'ALL' && tx.kategori !== cat) return false;
    if (start && tx.tanggalIso < start) return false;
    if (end && tx.tanggalIso > end) return false;
    if (q) {
      const hay = `${tx.kategori} ${tx.detail} ${tx.jenisDana} ${tx.tanggal}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const totalInc = filtered.filter(t => t.type === 'Pemasukan').reduce((s, t) => s + t.nominal, 0);
  const totalExp = filtered.filter(t => t.type === 'Pengeluaran').reduce((s, t) => s + t.nominal, 0);
  document.getElementById('historySummaryBar').textContent =
    `${filtered.length} transaksi • Masuk: ${formatRp(totalInc)} • Keluar: ${formatRp(totalExp)}`;

  renderTxList('historyList', filtered);
}

// Charts
function renderCharts() {
  if (typeof Chart === 'undefined') return;
  const bounds = getPeriodBounds(state.period);
  const list = filterByRange(state.transactions, bounds.start, bounds.end);

  const expByCat = {};
  let totalInc = 0, totalExp = 0;
  const dailyMap = {};

  list.forEach(tx => {
    if (!dailyMap[tx.tanggalIso]) dailyMap[tx.tanggalIso] = { inc: 0, exp: 0 };
    if (tx.type === 'Pemasukan') {
      totalInc += tx.nominal;
      dailyMap[tx.tanggalIso].inc += tx.nominal;
    } else {
      totalExp += tx.nominal;
      expByCat[tx.kategori] = (expByCat[tx.kategori] || 0) + tx.nominal;
      dailyMap[tx.tanggalIso].exp += tx.nominal;
    }
  });

  Object.values(state.charts).forEach(c => c.destroy());

  state.charts.cat = new Chart(document.getElementById('categoryChart'), {
    type: 'doughnut',
    data: {
      labels: Object.keys(expByCat),
      datasets: [{
        data: Object.values(expByCat),
        backgroundColor: ['#0d9488', '#14b8a6', '#2dd4bf', '#0284c7', '#6366f1', '#f59e0b', '#ec4899', '#f43f5e', '#64748b']
      }]
    },
    options: { responsive: true, maintainAspectRatio: false }
  });

  state.charts.comp = new Chart(document.getElementById('comparisonChart'), {
    type: 'bar',
    data: {
      labels: ['Pemasukan', 'Pengeluaran'],
      datasets: [{
        label: 'Total (Rp)',
        data: [totalInc, totalExp],
        backgroundColor: ['#059669', '#e11d48'],
        borderRadius: 10
      }]
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } }
  });

  const sortedDays = Object.keys(dailyMap).sort();
  state.charts.trend = new Chart(document.getElementById('trendChart'), {
    type: 'line',
    data: {
      labels: sortedDays.map(d => d.slice(5)),
      datasets: [
        { label: 'Pemasukan', data: sortedDays.map(d => dailyMap[d].inc), borderColor: '#059669', tension: 0.3 },
        { label: 'Pengeluaran', data: sortedDays.map(d => dailyMap[d].exp), borderColor: '#e11d48', tension: 0.3 }
      ]
    },
    options: { responsive: true, maintainAspectRatio: false }
  });
}

// Form Modal & Chips
function renderFormChips() {
  const cats = CATEGORIES[state.formType];
  if (!cats.includes(state.formCategory)) state.formCategory = cats[0];

  document.getElementById('categoryChips').innerHTML = cats.map(c =>
    `<button type="button" class="select-chip ${state.formCategory === c ? 'active' : ''}" data-cat="${c}">${c}</button>`
  ).join('');

  document.getElementById('fundChips').innerHTML = FUNDS.map(f =>
    `<button type="button" class="select-chip ${state.formFund === f ? 'active' : ''}" data-fund="${f}">${f}</button>`
  ).join('');
}

function openAddModal() {
  document.getElementById('modalTitle').textContent = 'Tambah Transaksi';
  document.getElementById('txId').value = '';
  document.getElementById('txRowNumber').value = '';
  document.getElementById('txNominal').value = '';
  document.getElementById('txDetail').value = '';
  document.getElementById('txDate').value = getTodayIso();
  document.getElementById('inputModeSwitch').classList.remove('hidden');
  setFormType('Pengeluaran');
  state.formFund = 'Cash';
  renderFormChips();
  document.getElementById('txModal').classList.remove('hidden');
}

window.openEditModal = function(id) {
  const tx = state.transactions.find(t => t.id === id);
  if (!tx) return;
  document.getElementById('modalTitle').textContent = 'Edit Transaksi';
  document.getElementById('txId').value = tx.id;
  document.getElementById('txRowNumber').value = tx.rowNumber || '';
  document.getElementById('txNominal').value = Number(tx.nominal).toLocaleString('id-ID');
  document.getElementById('txDetail').value = tx.detail || '';
  document.getElementById('txDate').value = tx.tanggalIso || getTodayIso();
  document.getElementById('inputModeSwitch').classList.add('hidden');
  document.getElementById('voicePanel').classList.add('hidden');

  setFormType(tx.type);
  state.formCategory = tx.kategori;
  state.formFund = FUNDS.includes(tx.jenisDana) ? tx.jenisDana : 'Lainnya';
  renderFormChips();
  document.getElementById('txModal').classList.remove('hidden');
};

function setFormType(type) {
  state.formType = type;
  document.querySelectorAll('.type-btn').forEach(b => b.classList.toggle('active', b.dataset.type === type));
  renderFormChips();
}

window.askDelete = function(id) {
  const tx = state.transactions.find(t => t.id === id);
  if (!tx) return;
  state.deleteTarget = tx;
  document.getElementById('deletePreviewText').textContent =
    `${tx.type}: ${tx.kategori} (${formatRp(tx.nominal)}) pada ${tx.tanggal}`;
  document.getElementById('confirmDeleteModal').classList.remove('hidden');
};

// Voice Note Parser (Bahasa Indonesia)
function startVoiceRecognition() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    showToast('Browser Anda belum mendukung Voice Note. Gunakan Chrome di Android.', 'error');
    return;
  }

  const recognition = new SpeechRecognition();
  recognition.lang = 'id-ID';
  recognition.interimResults = false;

  const btn = document.getElementById('voiceRecordBtn');
  const label = document.getElementById('voiceBtnLabel');
  const transcriptBox = document.getElementById('voiceTranscript');

  btn.classList.add('recording');
  label.textContent = 'Mendengarkan...';

  recognition.onresult = (event) => {
    const text = event.results[0][0].transcript;
    transcriptBox.textContent = `"${text}"`;
    transcriptBox.classList.remove('hidden');
    applyVoiceParsedData(text);
  };

  recognition.onerror = () => showToast('Suara tidak terdengar jelas, coba lagi.', 'error');
  recognition.onend = () => {
    btn.classList.remove('recording');
    label.textContent = 'Ketuk untuk Bicara';
  };

  recognition.start();
}

function applyVoiceParsedData(rawText) {
  const lower = rawText.toLowerCase();

  // 1. Deteksi Jenis
  const isIncome = /(gaji|rezeki|dapat|pemasukan|pendapatan|bonus|transfer masuk)/.test(lower);
  setFormType(isIncome ? 'Pemasukan' : 'Pengeluaran');

  // 2. Deteksi Nominal (misal: "50 ribu", "1.5 juta", "25000")
  let nominal = 0;
  const jutaMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*(?:juta|jt)/);
  const ribuMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*(?:ribu|rb)/);
  const numMatch = lower.match(/(\d[\d.]*)/);

  if (jutaMatch) nominal = Math.round(parseFloat(jutaMatch[1].replace(',', '.')) * 1000000);
  else if (ribuMatch) nominal = Math.round(parseFloat(ribuMatch[1].replace(',', '.')) * 1000);
  else if (numMatch) nominal = parseInt(numMatch[1].replace(/\./g, ''), 10);

  if (nominal > 0) {
    document.getElementById('txNominal').value = nominal.toLocaleString('id-ID');
  }

  // 3. Deteksi Jenis Dana
  if (lower.includes('bri')) state.formFund = 'BRI';
  else if (lower.includes('qris')) state.formFund = 'QRIS';
  else if (lower.includes('cash') || lower.includes('tunai')) state.formFund = 'Cash';
  else state.formFund = 'Lainnya';

  // 4. Deteksi Kategori
  const keywordMap = {
    Gaji: ['gaji'],
    Rezeki: ['rezeki', 'bonus', 'hadiah'],
    Shodaqoh: ['shodaqoh', 'sedekah', 'infaq', 'amal'],
    Tabungan: ['tabungan', 'nabung'],
    Jajan: ['jajan', 'kopi', 'cemilan', 'snack'],
    Makan: ['makan', 'sarapan', 'siang', 'malam', 'warteg', 'nasi'],
    'Beli Pakaian': ['pakaian', 'baju', 'celana', 'sepatu', 'kaos'],
    Bensin: ['bensin', 'bbm', 'pertamax', 'pertalite'],
    'Token Listrik': ['token', 'listrik', 'pln'],
    'Belanja Dapur/Kamar mandi': ['dapur', 'sabun', 'kamar mandi', 'sayur', 'minyak', 'beras']
  };

  for (const [cat, words] of Object.entries(keywordMap)) {
    if (words.some(w => lower.includes(w)) && CATEGORIES[state.formType].includes(cat)) {
      state.formCategory = cat;
      break;
    }
  }

  document.getElementById('txDetail').value = rawText;
  renderFormChips();
  showToast('Suara terisi otomatis! Cek lalu tekan Simpan.');
}

// Event Bindings
function bindEvents() {
  document.getElementById('setupForm').addEventListener('submit', (e) => {
    e.preventDefault();
    localStorage.setItem(STORAGE_KEYS.URL, document.getElementById('setupUrl').value.trim());
    localStorage.setItem(STORAGE_KEYS.PIN, document.getElementById('setupPin').value.trim());
    location.reload();
  });

  document.getElementById('settingsForm').addEventListener('submit', (e) => {
    e.preventDefault();
    localStorage.setItem(STORAGE_KEYS.URL, document.getElementById('settingsUrl').value.trim());
    localStorage.setItem(STORAGE_KEYS.PIN, document.getElementById('settingsPin').value.trim());
    showToast('Pengaturan disimpan');
    fetchTransactions();
  });

  document.getElementById('resetAppBtn').addEventListener('click', () => {
    localStorage.clear();
    location.reload();
  });

  document.getElementById('exportCsvBtn').addEventListener('click', () => {
    const header = 'Jenis,Tanggal,Kategori,Detail,Nominal,Jenis Dana,Bulan,ID\n';
    const rows = state.transactions.map(t =>
      [t.type, t.tanggal, `"${t.kategori}"`, `"${t.detail}"`, t.nominal, t.jenisDana, t.bulan, t.id].join(',')
    ).join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `finapp-backup-${getTodayIso()}.csv`;
    a.click();
  });

  document.getElementById('refreshBtn').addEventListener('click', fetchTransactions);

  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      state.activeTab = tab;
      document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `tab-${tab}`));
      if (tab === 'analytics') renderCharts();
    });
  });

  document.getElementById('seeAllHistoryBtn').addEventListener('click', () => {
    document.querySelector('.nav-item[data-tab="history"]').click();
  });

  document.querySelectorAll('.period-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      state.period = chip.dataset.period;
      document.querySelectorAll('.period-chip').forEach(c => c.classList.toggle('active', c === chip));
      document.getElementById('customDateRange').classList.toggle('hidden', state.period !== 'custom');
      renderDashboard();
      if (state.activeTab === 'analytics') renderCharts();
    });
  });

  ['customStartDate', 'customEndDate'].forEach(id => {
    document.getElementById(id).addEventListener('change', () => {
      renderDashboard();
      if (state.activeTab === 'analytics') renderCharts();
    });
  });

  ['searchInput', 'filterType', 'filterCategory', 'historyStartDate', 'historyEndDate'].forEach(id => {
    document.getElementById(id).addEventListener('input', renderHistory);
  });

  document.getElementById('fabAddBtn').addEventListener('click', openAddModal);
  document.getElementById('closeModalBtn').addEventListener('click', () => {
    document.getElementById('txModal').classList.add('hidden');
  });

  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-btn').forEach(b => b.classList.toggle('active', b === btn));
      document.getElementById('voicePanel').classList.toggle('hidden', btn.dataset.mode !== 'voice');
    });
  });

  document.getElementById('voiceRecordBtn').addEventListener('click', startVoiceRecognition);

  document.querySelectorAll('.type-btn').forEach(btn => {
    btn.addEventListener('click', () => setFormType(btn.dataset.type));
  });

  document.getElementById('categoryChips').addEventListener('click', (e) => {
    if (e.target.dataset.cat) {
      state.formCategory = e.target.dataset.cat;
      renderFormChips();
    }
  });

  document.getElementById('fundChips').addEventListener('click', (e) => {
    if (e.target.dataset.fund) {
      state.formFund = e.target.dataset.fund;
      renderFormChips();
    }
  });

  document.getElementById('txNominal').addEventListener('input', (e) => {
    const raw = e.target.value.replace(/[^\d]/g, '');
    e.target.value = raw ? Number(raw).toLocaleString('id-ID') : '';
  });

  document.querySelectorAll('.quick-amt-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const current = Number(document.getElementById('txNominal').value.replace(/[^\d]/g, '') || 0);
      const added = current + Number(btn.dataset.amt);
      document.getElementById('txNominal').value = added.toLocaleString('id-ID');
    });
  });

  document.getElementById('txForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const nominal = Number(document.getElementById('txNominal').value.replace(/[^\d]/g, '') || 0);
    if (!nominal || nominal <= 0) {
      showToast('Nominal harus lebih dari Rp 0', 'error');
      return;
    }

    const id = document.getElementById('txId').value;
    const rowNumber = document.getElementById('txRowNumber').value;
    const ok = await sendMutation({
      action: id ? 'update' : 'add',
      id,
      rowNumber,
      type: state.formType,
      nominal,
      kategori: state.formCategory,
      jenisDana: state.formFund,
      tanggalIso: document.getElementById('txDate').value,
      detail: document.getElementById('txDetail').value.trim()
    });

    if (ok) {
      document.getElementById('txModal').classList.add('hidden');
      showToast(id ? 'Transaksi diperbarui!' : 'Tersimpan ke Google Sheets!');
    }
  });

  document.getElementById('cancelDeleteBtn').addEventListener('click', () => {
    document.getElementById('confirmDeleteModal').classList.add('hidden');
  });

  document.getElementById('confirmDeleteBtn').addEventListener('click', async () => {
    const tx = state.deleteTarget;
    if (!tx) return;
    document.getElementById('confirmDeleteModal').classList.add('hidden');
    const ok = await sendMutation({
      action: 'delete',
      id: tx.id,
      rowNumber: tx.rowNumber,
      type: tx.type
    });
    if (ok) showToast('Transaksi dihapus.');
  });
}
