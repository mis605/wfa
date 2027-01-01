// ============================================================
// UTILS.JS - Utility: Kamera, Geolokasi, Helper
// ============================================================

// ============================================================
// HELPER FUNCTIONS
// ============================================================

function formatTanggal(dateStr) {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  return d.toLocaleDateString('id-ID', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
  });
}

function formatJam(timeStr) {
  if (!timeStr) return '-';
  return String(timeStr).substring(0, 5);
}

function formatTanggalPendek(dateStr) {
  if (!dateStr) return '-';
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('id-ID', {
    day: '2-digit', month: 'short', year: 'numeric'
  });
}

function hitungDurasi(jamMasuk, jamKeluar) {
  if (!jamMasuk || !jamKeluar) return '-';
  const [hm, mm] = jamMasuk.split(':').map(Number);
  const [hk, mk] = jamKeluar.split(':').map(Number);
  const diffMenit = (hk * 60 + mk) - (hm * 60 + mm);
  if (diffMenit < 0) return '-';
  const jam = Math.floor(diffMenit / 60);
  const menit = diffMenit % 60;
  return `${jam}j ${menit}m`;
}

function showToast(message, type = 'info', duration = 3500) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast--${type}`;
  
  const icons = {
    success: '✓',
    error: '✕',
    warning: '⚠',
    info: 'ℹ',
  };

  // textContent (bukan innerHTML): pesan sering memuat nama/pesan error dari data pengguna
  const icon = document.createElement('span');
  icon.className = 'toast__icon';
  icon.textContent = icons[type] || icons.info;
  const msg = document.createElement('span');
  msg.className = 'toast__msg';
  msg.textContent = message;
  toast.append(icon, msg);

  container.appendChild(toast);
  
  // Animate in
  requestAnimationFrame(() => toast.classList.add('toast--show'));
  
  setTimeout(() => {
    toast.classList.remove('toast--show');
    toast.addEventListener('transitionend', () => toast.remove(), { once: true });
  }, duration);
}

function setLoading(element, loading, originalText = '') {
  if (!element) return;
  if (loading) {
    element.disabled = true;
    element.dataset.originalText = element.textContent;
    element.setAttribute('aria-busy', 'true');
    element.innerHTML = '<span class="spinner" aria-hidden="true"></span><span class="sr-only">Memproses…</span>';
  } else {
    element.disabled = false;
    element.removeAttribute('aria-busy');
    element.textContent = originalText || element.dataset.originalText || 'Submit';
  }
}

// Tanggal hari ini di WIB (sama dengan jam server di database), format YYYY-MM-DD
function getTodayString() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
}

// Wajib dipakai untuk data pengguna (nama, catatan, email) yang disisipkan ke innerHTML.
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Semua modal pakai animasi show/hide yang sama
// Fokus pindah ke modal & halaman di belakangnya dikunci (inert) agar Tab tidak keluar; kembali ke pemicu saat ditutup.
let pemicu = null;
const appEl = () => document.getElementById('app');
const kunci = (on) => { const a = appEl(); if (a) a.inert = on; };

function openModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  if (!document.querySelector('.modal--show')) pemicu = document.activeElement;
  modal.classList.remove('hidden');
  modal.classList.add('modal--show');
  if (!appEl()?.contains(modal)) kunci(true);
  (modal.querySelector('input:not([readonly]):not([type=hidden]):not([type=checkbox]),select,textarea') ||
    modal.querySelector('.btn-primary') || modal.querySelector('button'))?.focus();
}

function closeModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.classList.remove('modal--show');
  setTimeout(() => modal.classList.add('hidden'), 300);
  if (!document.querySelector('.modal--show:not(#' + id + ')')) { kunci(false); pemicu?.focus?.(); pemicu = null; }
}

// Escape menutup modal teratas lewat tombol Batal/Tutupnya; modal wajib (tanpa tombol itu) tak bisa ditutup.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const m = [...document.querySelectorAll('.modal--show')].pop();
  const tombol = m && [...m.querySelectorAll('button')].find(b => b.offsetParent && /batal|close|tutup/.test(b.id));
  tombol?.click();
});

export {
  formatTanggal, formatJam, formatTanggalPendek,
  hitungDurasi, showToast, setLoading, getTodayString,
  escapeHtml, openModal, closeModal
};

// User tanpa NRK (dari TAC) disimpan dengan kunci internal "TAC-<id>"; di layar dikosongkan.
export const nrkTampil = (n) => (String(n || '').startsWith('TAC-') ? '' : String(n || ''));
