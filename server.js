process.on('uncaughtException', (err) => { console.error('에러 무시:', err.message); });
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');

const { db, initDb } = require('./database');
const { syncDbToCsv, syncCsvToDb, CSV_PATH } = require('./csv_sync');
const { runMatching } = require('./matching_engine');

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Session settings
const sessionMiddleware = session({
  secret: 'univ-escape-secret-key-123456789',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 1000 * 60 * 60 * 24 } // 24 hours
});
app.use(sessionMiddleware);

// Share session with Socket.io
io.use((socket, next) => {
  sessionMiddleware(socket.request, socket.request.res || {}, next);
});

// Helper checking authentication
function requireAuth(req, res, next) {
  if (req.session && req.session.userId) {
    next();
  } else {
    res.status(401).json({ error: '로그인이 필요합니다.' });
  }
}

// -------------------------------------------------------------
// Authentication & User Profile API
// -------------------------------------------------------------

// 1. Register User
app.post('/api/auth/register', (req, res) => {
  const { username, password, name, student_number, department, preferred_genres, preferred_regions } = req.body;

  if (!username || !password || !name || !student_number || !department) {
    return res.status(400).json({ error: '필수 입력 항목이 누락되었습니다.' });
  }

  bcrypt.hash(password, 10, (hashErr, hashedPassword) => {
    if (hashErr) return res.status(500).json({ error: '비밀번호 암호화 중 오류 발생' });

    db.run(`
      INSERT INTO users (username, password, name, student_number, department, preferred_genres, preferred_regions)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [username, hashedPassword, name, student_number, department, preferred_genres || '', preferred_regions || ''], function(err) {
      if (err) {
        if (err.message.includes('UNIQUE constraint failed')) {
          return res.status(400).json({ error: '이미 존재하는 아이디입니다.' });
        }
        return res.status(500).json({ error: '회원가입 실패' });
      }

      const newUserId = this.lastID;
      // Auto sync database to applicants.csv
      syncDbToCsv(db).catch(console.error);

      res.status(201).json({ message: '회원가입 완료', userId: newUserId });
    });
  });
});

// 2. Login User
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: '아이디와 비밀번호를 입력해주세요.' });
  }

  db.get('SELECT * FROM users WHERE username = ?', [username], (err, user) => {
    if (err) return res.status(500).json({ error: '로그인 검증 중 오류 발생' });
    if (!user) return res.status(400).json({ error: '아이디 혹은 비밀번호가 틀립니다.' });

    bcrypt.compare(password, user.password, (bcryptErr, match) => {
      if (bcryptErr) return res.status(500).json({ error: '로그인 검증 중 오류 발생' });
      if (!match) return res.status(400).json({ error: '아이디 혹은 비밀번호가 틀립니다.' });

      req.session.userId = user.id;
      req.session.username = user.username;
      req.session.name = user.name;
      req.session.isAdmin = user.username === 'admin'; // Basic admin check

      res.json({
        message: '로그인 성공',
        user: {
          id: user.id,
          username: user.username,
          name: user.name,
          studentNumber: user.student_number,
          department: user.department,
          preferredGenres: user.preferred_genres,
          preferredRegions: user.preferred_regions
        }
      });
    });
  });
});

// 3. Logout User
app.post('/api/auth/logout', (req, res) => {
  req.session.destroy((err) => {
    if (err) return res.status(500).json({ error: '로그아웃 실패' });
    res.json({ message: '로그아웃 성공' });
  });
});

// 4. Get Current User Info
app.get('/api/auth/me', (req, res) => {
  if (req.session && req.session.userId) {
    db.get(`
      SELECT id, username, name, student_number, department, preferred_genres, preferred_regions 
      FROM users WHERE id = ?
    `, [req.session.userId], (err, user) => {
      if (err) return res.status(500).json({ error: '유저 정보 획득 실패' });
      if (!user) return res.status(404).json({ error: '유저를 찾을 수 없습니다.' });

      res.json({
        user: {
          id: user.id,
          username: user.username,
          name: user.name,
          studentNumber: user.student_number,
          department: user.department,
          preferredGenres: user.preferred_genres,
          preferredRegions: user.preferred_regions,
          isAdmin: user.username === 'admin'
        }
      });
    });
  } else {
    res.status(401).json({ user: null });
  }
});

// 5. Update Profile
app.post('/api/profile/update', requireAuth, (req, res) => {
  const { preferred_genres, preferred_regions, department } = req.body;
  const userId = req.session.userId;

  db.run(`
    UPDATE users 
    SET preferred_genres = ?, preferred_regions = ?, department = ?
    WHERE id = ?
  `, [preferred_genres || '', preferred_regions || '', department, userId], (err) => {
    if (err) return res.status(500).json({ error: '프로필 수정 실패' });

    // Sync to CSV
    syncDbToCsv(db).catch(console.error);
    res.json({ message: '프로필이 성공적으로 수정되었습니다.' });
  });
});

// -------------------------------------------------------------
// Matching API
// -------------------------------------------------------------

// 6. Submit Matching Request
app.post('/api/match/request', requireAuth, (req, res) => {
  const { date, theme, region, time_slot } = req.body;
  const userId = req.session.userId;

  if (!date || !theme || !region || !time_slot) {
    return res.status(400).json({ error: '모든 매칭 희망 조건을 입력해 주세요.' });
  }

  // Check if already has a waiting request
  db.get(`
    SELECT id FROM matching_requests 
    WHERE user_id = ? AND status = 'waiting'
  `, [userId], (err, row) => {
    if (err) return res.status(500).json({ error: '매칭 이력 검증 오류' });
    if (row) return res.status(400).json({ error: '이미 대기 중인 매칭 신청이 존재합니다.' });

    db.run(`
      INSERT INTO matching_requests (user_id, date, theme, region, time_slot)
      VALUES (?, ?, ?, ?, ?)
    `, [userId, date, theme, region, time_slot], async function(insertErr) {
      if (insertErr) return res.status(500).json({ error: '매칭 신청 실패' });

      res.status(201).json({ message: '매칭 신청 완료! 대기열에 등록되었습니다.' });

      // Run matching logic asynchronously right away
      try {
        await runMatching(db, io);
      } catch (matchErr) {
        console.error('[Scheduler] Matching execution failed:', matchErr);
      }
    });
  });
});

// 7. Get user's active matching status
app.get('/api/match/status', requireAuth, (req, res) => {
  const userId = req.session.userId;

  db.get(`
    SELECT * FROM matching_requests 
    WHERE user_id = ? 
    ORDER BY created_at DESC LIMIT 1
  `, [userId], (err, request) => {
    if (err) return res.status(500).json({ error: '매칭 현황 로드 실패' });
    res.json({ request: request || null });
  });
});

// -------------------------------------------------------------
// Chat & Messages API
// -------------------------------------------------------------

// 8. Get active chat rooms for user
app.get('/api/chats', requireAuth, (req, res) => {
  const userId = req.session.userId;

  const query = `
    SELECT c.*, 
           (SELECT GROUP_CONCAT(u.name, ', ') 
            FROM chat_members cm2 
            JOIN users u ON cm2.user_id = u.id 
            WHERE cm2.chat_id = c.id) as members
    FROM chats c
    JOIN chat_members cm ON c.id = cm.chat_id
    WHERE cm.user_id = ?
    ORDER BY c.created_at DESC
  `;

  db.all(query, [userId], (err, chatRooms) => {
    if (err) return res.status(500).json({ error: '채팅방 목록 획득 실패' });
    res.json({ chatRooms });
  });
});

// 9. Get messages for specific chat room
app.get('/api/chats/:id/messages', requireAuth, (req, res) => {
  const chatId = req.params.id;
  const userId = req.session.userId;

  // Verify membership
  db.get(`
    SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?
  `, [chatId, userId], (err, row) => {
    if (err) return res.status(500).json({ error: '채팅방 멤버 검증 실패' });
    if (!row) return res.status(403).json({ error: '접근 권한이 없는 채팅방입니다.' });

    db.all(`
      SELECT cm.*, u.name as sender_name 
      FROM chat_messages cm
      LEFT JOIN users u ON cm.user_id = u.id
      WHERE cm.chat_id = ?
      ORDER BY cm.created_at ASC
    `, [chatId], (msgErr, messages) => {
      if (msgErr) return res.status(500).json({ error: '메시지 로드 실패' });
      res.json({ messages });
    });
  });
});

// -------------------------------------------------------------
// Theme Management & History API
// -------------------------------------------------------------

// 10. Search themes
app.get('/api/themes/search', (req, res) => {
  const { region, genre } = req.query;
  let query = 'SELECT * FROM themes WHERE 1=1';
  const params = [];

  if (region) {
    query += ' AND region = ?';
    params.push(region);
  }
  if (genre) {
    query += ' AND genre = ?';
    params.push(genre);
  }

  db.all(query, params, (err, themes) => {
    if (err) return res.status(500).json({ error: '테마 검색 실패' });
    res.json({ themes });
  });
});

// 11. Add Completed Theme (Mark as Escape completed)
app.post('/api/themes/complete', requireAuth, (req, res) => {
  const { theme_name } = req.body;
  const userId = req.session.userId;

  if (!theme_name) return res.status(400).json({ error: '테마명을 입력해 주세요.' });

  db.run(`
    INSERT INTO completed_themes (user_id, theme_name)
    VALUES (?, ?)
  `, [userId, theme_name], (err) => {
    if (err) return res.status(500).json({ error: '체험 테마 기록 실패' });
    res.json({ message: '체험 테마가 성공적으로 등록되었습니다!' });
  });
});

// 12. Get completed themes list for user
app.get('/api/themes/completed', requireAuth, (req, res) => {
  const userId = req.session.userId;

  db.all(`
    SELECT * FROM completed_themes 
    WHERE user_id = ? 
    ORDER BY completed_at DESC
  `, [userId], (err, themes) => {
    if (err) return res.status(500).json({ error: '체험 이력 로드 실패' });
    res.json({ themes });
  });
});

// -------------------------------------------------------------
// Admin APIs
// -------------------------------------------------------------

// Simple helper for admin restriction
function requireAdmin(req, res, next) {
  if (req.session && req.session.userId && req.session.isAdmin) {
    next();
  } else {
    res.status(403).json({ error: '관리자 권한이 필요합니다.' });
  }
}

// 13. Get all applicants list (Admin only)
app.get('/api/admin/users', requireAuth, requireAdmin, (req, res) => {
  db.all(`
    SELECT id, username, name, student_number, department, preferred_genres, preferred_regions, created_at 
    FROM users 
    WHERE username != 'admin'
    ORDER BY name ASC
  `, [], (err, users) => {
    if (err) return res.status(500).json({ error: '회원 목록 로드 실패' });
    res.json({ users });
  });
});

// 14. Export CSV (Admin only)
app.get('/api/admin/csv/export', requireAuth, requireAdmin, async (req, res) => {
  try {
    const csvFilePath = await syncDbToCsv(db);
    res.download(csvFilePath, 'applicants.csv');
  } catch (err) {
    res.status(500).json({ error: 'CSV 내보내기 실패' });
  }
});

// 15. Import CSV (Admin only)
app.post('/api/admin/csv/import', requireAuth, requireAdmin, async (req, res) => {
  const { csvContent } = req.body;

  if (!csvContent) {
    return res.status(400).json({ error: '업로드할 CSV 콘텐츠가 비어 있습니다.' });
  }

  // Create a temporary file to parse
  const tempFilePath = path.join(__dirname, 'data', `temp_import_${Date.now()}.csv`);
  fs.writeFileSync(tempFilePath, csvContent, 'utf-8');

  try {
    const importedCount = await syncCsvToDb(db, tempFilePath);
    // Delete temp file
    fs.unlinkSync(tempFilePath);
    res.json({ message: `성공적으로 ${importedCount}명의 지원자 데이터를 동기화했습니다.` });
  } catch (err) {
    if (fs.existsSync(tempFilePath)) {
      fs.unlinkSync(tempFilePath);
    }
    console.error('[CSV Import Error]:', err);
    res.status(500).json({ error: `CSV 가져오기 실패: ${err.message}` });
  }
});

// -------------------------------------------------------------
// Socket.io Events Handlers
// -------------------------------------------------------------
io.on('connection', (socket) => {
  const session = socket.request.session;
  const userId = session ? session.userId : null;

  if (userId) {
    // 1. Join user's individual room for push notifications (e.g. match success)
    socket.join(`user_${userId}`);
    console.log(`[Socket] User #${userId} joined individual notification room.`);
  }

  // 2. Join specific chat room
  socket.on('join_chat_room', ({ chatId }) => {
    socket.join(`chat_${chatId}`);
    console.log(`[Socket] User #${userId || 'Guest'} joined chat room #${chatId}`);
  });

  // 3. Handle messages sending
  socket.on('send_chat_message', ({ chatId, content }) => {
    if (!userId) return;

    db.run(`
      INSERT INTO chat_messages (chat_id, user_id, content) 
      VALUES (?, ?, ?)
    `, [chatId, userId, content], function(err) {
      if (err) {
        console.error('[Socket] Error saving chat message:', err);
        return;
      }

      const msgId = this.lastID;
      db.get('SELECT name FROM users WHERE id = ?', [userId], (nameErr, user) => {
        const senderName = user ? user.name : 'Unknown';
        const msgPayload = {
          id: msgId,
          chat_id: chatId,
          user_id: userId,
          content,
          sender_name: senderName,
          created_at: new Date().toISOString()
        };

        // Broadcast to chat room
        io.to(`chat_${chatId}`).emit('receive_chat_message', msgPayload);
      });
    });
  });

  socket.on('disconnect', () => {
    console.log(`[Socket] Client disconnected: ${socket.id}`);
  });
});

// Start Server after DB Init
initDb().then(() => {
  // Create admin user if not exists
  db.get("SELECT id FROM users WHERE username = 'admin'", (err, row) => {
    if (!row) {
      bcrypt.hash('admin1234', 10, (hashErr, hashedPassword) => {
        if (!hashErr) {
          db.run(`
            INSERT INTO users (username, password, name, student_number, department, preferred_genres, preferred_regions)
            VALUES ('admin', ?, '관리자', '000000', '동아리운영진', '전체', '전체')
          `);
        }
      });
    }
  });

  server.listen(PORT, () => {
    console.log(`[Server] University Escape matching server running on http://localhost:${PORT}`);
  });
}).catch(err => {
  console.error('[Server] Database initialization failed. Shutting down.', err);
});
