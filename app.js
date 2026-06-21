let socket = null;
let currentUser = null;
let activeChatId = null;
let activeRoomMembers = [];

// DOM Elements
const authWrapper = document.getElementById('authWrapper');
const dashboardWrapper = document.getElementById('dashboardWrapper');
const navLinks = document.getElementById('navLinks');
const userBadge = document.getElementById('userBadge');
const adminLink = document.getElementById('adminLink');
const btnLogout = document.getElementById('btnLogout');

const formLogin = document.getElementById('formLogin');
const formRegister = document.getElementById('formRegister');
const tabLoginBtn = document.getElementById('tabLoginBtn');
const tabRegisterBtn = document.getElementById('tabRegisterBtn');

const formProfile = document.getElementById('formProfile');
const profNameNum = document.getElementById('profNameNum');
const profDept = document.getElementById('profDept');

const formMatchRequest = document.getElementById('formMatchRequest');
const matchDate = document.getElementById('matchDate');
const matchRegion = document.getElementById('matchRegion');
const matchTheme = document.getElementById('matchTheme');
const matchTime = document.getElementById('matchTime');

const matchPendingCard = document.getElementById('matchPendingCard');
const pendingDate = document.getElementById('pendingDate');
const pendingTheme = document.getElementById('pendingTheme');
const pendingRegion = document.getElementById('pendingRegion');
const pendingTime = document.getElementById('pendingTime');

const chatPanel = document.getElementById('chatPanel');
const roomList = document.getElementById('roomList');
const chatMainArea = document.getElementById('chatMainArea');
const chatPlaceholderArea = document.getElementById('chatPlaceholderArea');
const activeRoomName = document.getElementById('activeRoomName');
const activeRoomDate = document.getElementById('activeRoomDate');
const chatMessagesArea = document.getElementById('chatMessagesArea');
const chatInput = document.getElementById('chatInput');

const historyTitle = document.getElementById('historyTitle');
const formCompleteTheme = document.getElementById('formCompleteTheme');
const compThemeName = document.getElementById('compThemeName');
const historyList = document.getElementById('historyList');

// Initialize App
document.addEventListener('DOMContentLoaded', () => {
  // Set minimum date in matching request to today
  const today = new Date().toISOString().split('T')[0];
  matchDate.min = today;

  checkSession();
  setupEventListeners();
});

function setupEventListeners() {
  formLogin.addEventListener('submit', handleLogin);
  formRegister.addEventListener('submit', handleRegister);
  btnLogout.addEventListener('click', handleLogout);
  formProfile.addEventListener('submit', handleProfileUpdate);
  formMatchRequest.addEventListener('submit', handleMatchRequest);
  formCompleteTheme.addEventListener('submit', handleCompleteTheme);
}

// -------------------------------------------------------------
// Auth Logic
// -------------------------------------------------------------
function switchAuthTab(tab) {
  if (tab === 'login') {
    tabLoginBtn.classList.add('active');
    tabRegisterBtn.classList.remove('active');
    formLogin.style.display = 'block';
    formRegister.style.display = 'none';
  } else {
    tabLoginBtn.classList.remove('active');
    tabRegisterBtn.classList.add('active');
    formLogin.style.display = 'none';
    formRegister.style.display = 'block';
  }
}

async function checkSession() {
  try {
    const res = await fetch('/api/auth/me');
    const data = await res.json();
    if (data.user) {
      currentUser = data.user;
      showDashboard();
    } else {
      showAuth();
    }
  } catch (err) {
    showAuth();
  }
}

async function handleLogin(e) {
  e.preventDefault();
  const username = document.getElementById('loginUsername').value;
  const password = document.getElementById('loginPassword').value;

  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json();

    if (res.ok) {
      currentUser = data.user;
      showDashboard();
    } else {
      alert(data.error || '로그인 실패');
    }
  } catch (err) {
    alert('로그인 처리 중 에러가 발생했습니다.');
  }
}

async function handleRegister(e) {
  e.preventDefault();
  const name = document.getElementById('regName').value;
  const student_number = document.getElementById('regStudentNumber').value;
  const department = document.getElementById('regDepartment').value;
  const username = document.getElementById('regUsername').value;
  const password = document.getElementById('regPassword').value;

  const genres = Array.from(document.querySelectorAll('input[name="regGenres"]:checked')).map(el => el.value).join(',');
  const regions = Array.from(document.querySelectorAll('input[name="regRegions"]:checked')).map(el => el.value).join(',');

  try {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username, password, name, student_number, department,
        preferred_genres: genres,
        preferred_regions: regions
      })
    });
    const data = await res.json();

    if (res.ok) {
      alert('회원가입이 완료되었습니다! 로그인해 주세요.');
      switchAuthTab('login');
      // Clear inputs
      formRegister.reset();
    } else {
      alert(data.error || '회원가입 실패');
    }
  } catch (err) {
    alert('회원가입 처리 중 에러가 발생했습니다.');
  }
}

async function handleLogout() {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
    if (socket) {
      socket.disconnect();
      socket = null;
    }
    currentUser = null;
    showAuth();
  } catch (err) {
    alert('로그아웃 에러');
  }
}

// -------------------------------------------------------------
// UI Navigation
// -------------------------------------------------------------
function showAuth() {
  authWrapper.style.display = 'block';
  dashboardWrapper.style.display = 'none';
  navLinks.style.display = 'none';
  adminLink.style.display = 'none';
}

function showDashboard() {
  authWrapper.style.display = 'none';
  dashboardWrapper.style.display = 'block';
  navLinks.style.display = 'flex';

  userBadge.innerText = `${currentUser.name} (${currentUser.studentNumber})`;
  if (currentUser.isAdmin) {
    adminLink.style.display = 'inline-block';
  } else {
    adminLink.style.display = 'none';
  }

  // Init socket connection
  setupSocket();

  // Populate data
  populateProfileForm();
  loadMatchingStatus();
  loadChats();
  loadCompletedThemes();
}

// -------------------------------------------------------------
// Socket Connection Setup
// -------------------------------------------------------------
function setupSocket() {
  if (socket) return;
  socket = io();

  // Handle immediate match alerts
  socket.on('match_success', (data) => {
    alert(`🎉 방탈출 매칭이 성사되었습니다!\n날짜: ${data.date}\n메이트: ${data.members.join(', ')}`);
    // Reload matching state and chats
    loadMatchingStatus();
    loadChats();
  });

  socket.on('receive_chat_message', (msg) => {
    if (activeChatId && Number(msg.chat_id) === Number(activeChatId)) {
      appendMessage(msg, Number(msg.user_id) === Number(currentUser.id));
      chatMessagesArea.scrollTop = chatMessagesArea.scrollHeight;
    }
    // Update room list sidebar in case of last message changes
    loadChats();
  });
}

// -------------------------------------------------------------
// Profile View Logic
// -------------------------------------------------------------
function populateProfileForm() {
  profNameNum.value = `${currentUser.name} / ${currentUser.studentNumber}`;
  profDept.value = currentUser.department;

  // Set checkbox checked statuses
  const genres = currentUser.preferredGenres ? currentUser.preferredGenres.split(',') : [];
  const regions = currentUser.preferredRegions ? currentUser.preferredRegions.split(',') : [];

  document.querySelectorAll('input[name="profGenres"]').forEach(cb => {
    cb.checked = genres.includes(cb.value);
  });
  document.querySelectorAll('input[name="profRegions"]').forEach(cb => {
    cb.checked = regions.includes(cb.value);
  });

  historyTitle.innerText = `${currentUser.name}님이 체험 완료한 테마 기록`;
}

async function handleProfileUpdate(e) {
  e.preventDefault();
  const department = profDept.value;
  const genres = Array.from(document.querySelectorAll('input[name="profGenres"]:checked')).map(el => el.value).join(',');
  const regions = Array.from(document.querySelectorAll('input[name="profRegions"]:checked')).map(el => el.value).join(',');

  try {
    const res = await fetch('/api/profile/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        department,
        preferred_genres: genres,
        preferred_regions: regions
      })
    });
    const data = await res.json();

    if (res.ok) {
      alert('프로필 정보가 정상적으로 수정되었습니다.');
      // Refresh current user info cache
      currentUser.department = department;
      currentUser.preferredGenres = genres;
      currentUser.preferredRegions = regions;
      populateProfileForm();
    } else {
      alert(data.error || '프로필 수정 실패');
    }
  } catch (err) {
    alert('프로필 수정 중 에러가 발생했습니다.');
  }
}

// -------------------------------------------------------------
// Matching View Logic
// -------------------------------------------------------------
async function onMatchRegionChange() {
  const region = matchRegion.value;
  matchTheme.innerHTML = '<option value="">테마를 선택해 주세요</option>';

  if (!region) return;

  try {
    const res = await fetch(`/api/themes/search?region=${encodeURIComponent(region)}`);
    const data = await res.json();

    if (res.ok && data.themes) {
      data.themes.forEach(theme => {
        const opt = document.createElement('option');
        opt.value = theme.title;
        opt.innerText = `[${theme.genre}] ${theme.title} (난이도 ${theme.difficulty})`;
        matchTheme.appendChild(opt);
      });
      // Add custom write-in option at the end
      const customOpt = document.createElement('option');
      customOpt.value = "기타 (채팅방 조율)";
      customOpt.innerText = "기타 (직접 작성 / 채팅방에서 조율)";
      matchTheme.appendChild(customOpt);
    }
  } catch (err) {
    console.error('테마 추천 리스트 획득 실패:', err);
  }
}

async function loadMatchingStatus() {
  try {
    const res = await fetch('/api/match/status');
    const data = await res.json();

    if (data.request && data.request.status === 'waiting') {
      // Matching is pending
      matchPendingCard.style.display = 'block';
      formMatchRequest.style.display = 'none';

      pendingDate.innerText = data.request.date;
      pendingTheme.innerText = data.request.theme;
      pendingRegion.innerText = data.request.region;
      pendingTime.innerText = data.request.time_slot;
    } else {
      // Free to request
      matchPendingCard.style.display = 'none';
      formMatchRequest.style.display = 'block';
      formMatchRequest.reset();
      matchTheme.innerHTML = '<option value="">테마를 선택해 주세요</option>';
    }
  } catch (err) {
    console.error('매칭 상태 조회 실패:', err);
  }
}

async function handleMatchRequest(e) {
  e.preventDefault();
  const date = matchDate.value;
  const region = matchRegion.value;
  const theme = matchTheme.value;
  const time_slot = matchTime.value;

  try {
    const res = await fetch('/api/match/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date, region, theme, time_slot })
    });
    const data = await res.json();

    if (res.ok) {
      alert(data.message);
      loadMatchingStatus();
    } else {
      alert(data.error || '매칭 신청 실패');
    }
  } catch (err) {
    alert('매칭 신청 처리 중 에러가 발생했습니다.');
  }
}

// -------------------------------------------------------------
// Chat Room Logic
// -------------------------------------------------------------
async function loadChats() {
  try {
    const res = await fetch('/api/chats');
    const data = await res.json();

    if (res.ok && data.chatRooms && data.chatRooms.length > 0) {
      chatPanel.style.display = 'block';
      roomList.innerHTML = '';

      data.chatRooms.forEach(room => {
        const item = document.createElement('div');
        item.className = `room-item ${activeChatId === room.id ? 'active' : ''}`;
        item.onclick = () => selectChatRoom(room.id, room.members, room.date);

        item.innerHTML = `
          <div class="room-name">📅 ${room.date} 방탈출방</div>
          <div class="room-members">${room.members}</div>
        `;
        roomList.appendChild(item);
      });
    } else {
      chatPanel.style.display = 'none';
    }
  } catch (err) {
    console.error('채팅 목록 로딩 오류:', err);
  }
}

async function selectChatRoom(chatId, members, date) {
  activeChatId = chatId;
  activeRoomMembers = members.split(', ');

  // CSS active class toggle
  document.querySelectorAll('.room-item').forEach(el => el.classList.remove('active'));
  // Re-run list to ensure selected is styled
  loadChats();

  chatPlaceholderArea.style.display = 'none';
  chatMainArea.style.display = 'flex';

  activeRoomName.innerText = `📅 ${date} 방탈출 대화방`;
  activeRoomDate.innerText = `멤버: ${members}`;

  // Join room in socket
  socket.emit('join_chat_room', { chatId });

  // Load old messages
  try {
    const res = await fetch(`/api/chats/${chatId}/messages`);
    const data = await res.json();

    if (res.ok && data.messages) {
      chatMessagesArea.innerHTML = '';
      data.messages.forEach(msg => {
        appendMessage(msg, Number(msg.user_id) === Number(currentUser.id));
      });
      // Scroll to bottom
      chatMessagesArea.scrollTop = chatMessagesArea.scrollHeight;
    }
  } catch (err) {
    console.error('메시지 이력 불러오기 에러:', err);
  }
}

function appendMessage(msg, isSelf) {
  const msgEl = document.createElement('div');

  if (Number(msg.user_id) === 0) {
    // System message
    msgEl.className = 'chat-message system';
    msgEl.innerHTML = `<div class="msg-bubble">${msg.content}</div>`;
  } else {
    // Ordinary user message
    msgEl.className = `chat-message ${isSelf ? 'self' : 'other'}`;
    const timeFormatted = new Date(msg.created_at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });

    msgEl.innerHTML = `
      <div class="msg-sender">${isSelf ? '' : msg.sender_name}</div>
      <div class="msg-bubble">${msg.content}</div>
      <div class="msg-time">${timeFormatted}</div>
    `;
  }

  chatMessagesArea.appendChild(msgEl);
}

function sendChatMessage() {
  const content = chatInput.value.trim();
  if (!content || !activeChatId) return;

  socket.emit('send_chat_message', {
    chatId: activeChatId,
    content
  });

  chatInput.value = '';
}

// -------------------------------------------------------------
// Completed Theme Logs (History)
// -------------------------------------------------------------
async function loadCompletedThemes() {
  try {
    const res = await fetch('/api/themes/completed');
    const data = await res.json();

    if (res.ok && data.themes) {
      historyList.innerHTML = '';
      if (data.themes.length === 0) {
        historyList.innerHTML = '<div style="color:var(--text-muted); font-size:0.9rem;">체험 완료된 기록이 아직 없습니다. 아래 폼을 통해 추가해보세요!</div>';
        return;
      }

      data.themes.forEach(theme => {
        const item = document.createElement('div');
        item.className = 'history-item';
        const dateFormatted = new Date(theme.completed_at).toLocaleDateString('ko-KR');

        item.innerHTML = `
          <div class="history-name">🔑 ${theme.theme_name}</div>
          <div class="history-date">${dateFormatted}</div>
        `;
        historyList.appendChild(item);
      });
    }
  } catch (err) {
    console.error('완료 이력 로드 실패:', err);
  }
}

async function handleCompleteTheme(e) {
  e.preventDefault();
  const theme_name = compThemeName.value.trim();
  if (!theme_name) return;

  try {
    const res = await fetch('/api/themes/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme_name })
    });
    const data = await res.json();

    if (res.ok) {
      compThemeName.value = '';
      loadCompletedThemes();
    } else {
      alert(data.error || '기록 추가 실패');
    }
  } catch (err) {
    alert('체험 테마 등록 에러');
  }
}
