document.addEventListener('DOMContentLoaded', () => {
  checkAdminSession();
  setupDragAndDrop();
});

const userTableBody = document.getElementById('userTableBody');
const uploadStatus = document.getElementById('uploadStatus');
const csvDropZone = document.getElementById('csvDropZone');

async function checkAdminSession() {
  try {
    const res = await fetch('/api/auth/me');
    const data = await res.json();

    if (!data.user || !data.user.isAdmin) {
      alert('관리자 권한이 없습니다. 메인 페이지로 이동합니다.');
      window.location.href = '/';
    } else {
      loadUsers();
    }
  } catch (err) {
    window.location.href = '/';
  }
}

async function loadUsers() {
  try {
    const res = await fetch('/api/admin/users');
    const data = await res.json();

    if (res.ok && data.users) {
      userTableBody.innerHTML = '';
      if (data.users.length === 0) {
        userTableBody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:var(--text-muted);">등록된 부원이 없습니다.</td></tr>';
        return;
      }

      data.users.forEach(user => {
        const tr = document.createElement('tr');
        const dateFormatted = new Date(user.created_at).toLocaleString('ko-KR');

        tr.innerHTML = `
          <td>${user.id}</td>
          <td><strong>${user.name}</strong></td>
          <td>${user.student_number}</td>
          <td>${user.department}</td>
          <td>${user.preferred_genres || '-'}</td>
          <td>${user.preferred_regions || '-'}</td>
          <td style="color:var(--text-muted); font-size:0.8rem;">${dateFormatted}</td>
        `;
        userTableBody.appendChild(tr);
      });
    }
  } catch (err) {
    console.error('사용자 리스트 로드 오류:', err);
  }
}

// Export CSV
function exportCsv() {
  // Directly trigger downlaod endpoint
  window.location.href = '/api/admin/csv/export';
}

// Handle CSV File Upload
function handleCsvUpload(event) {
  const file = event.target.files[0];
  if (!file) return;

  processCsvFile(file);
}

function processCsvFile(file) {
  if (file.type !== "text/csv" && !file.name.endsWith('.csv')) {
    uploadStatus.style.color = '#ff4d6d';
    uploadStatus.innerText = "❌ CSV 파일만 업로드할 수 있습니다.";
    return;
  }

  const reader = new FileReader();
  uploadStatus.style.color = 'var(--text-secondary)';
  uploadStatus.innerText = "⏳ 파일 읽는 중...";

  reader.onload = async (e) => {
    const csvContent = e.target.result;

    uploadStatus.innerText = "⏳ 서버에 전송하여 동기화하는 중...";

    try {
      const res = await fetch('/api/admin/csv/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csvContent })
      });
      const data = await res.json();

      if (res.ok) {
        uploadStatus.style.color = '#5bb3ff';
        uploadStatus.innerText = `✔️ ${data.message}`;
        loadUsers(); // Refresh table
      } else {
        uploadStatus.style.color = '#ff4d6d';
        uploadStatus.innerText = `❌ 오류: ${data.error}`;
      }
    } catch (err) {
      uploadStatus.style.color = '#ff4d6d';
      uploadStatus.innerText = "❌ 서버 통신 오류가 발생했습니다.";
    }
  };

  reader.onerror = () => {
    uploadStatus.style.color = '#ff4d6d';
    uploadStatus.innerText = "❌ 파일을 읽는 데 실패했습니다.";
  };

  reader.readAsText(file, 'utf-8');
}

// Drag & Drop Setup
function setupDragAndDrop() {
  ['dragenter', 'dragover'].forEach(eventName => {
    csvDropZone.addEventListener(eventName, (e) => {
      e.preventDefault();
      csvDropZone.style.borderColor = 'var(--neon-purple)';
      csvDropZone.style.background = 'rgba(157, 78, 221, 0.05)';
    }, false);
  });

  ['dragleave', 'drop'].forEach(eventName => {
    csvDropZone.addEventListener(eventName, (e) => {
      e.preventDefault();
      csvDropZone.style.borderColor = 'var(--border-glass)';
      csvDropZone.style.background = 'transparent';
    }, false);
  });

  csvDropZone.addEventListener('drop', (e) => {
    const dt = e.dataTransfer;
    const file = dt.files[0];
    if (file) {
      processCsvFile(file);
    }
  }, false);
}
