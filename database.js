const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR);
}

const DB_PATH = path.join(DATA_DIR, 'database.sqlite');
const db = new sqlite3.Database(DB_PATH);

function initDb() {
  return new Promise((resolve, reject) => {
    db.serialize(() => {
      // 1. Users Table
      db.run(`
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT UNIQUE NOT NULL,
          password TEXT NOT NULL,
          name TEXT NOT NULL,
          student_number TEXT NOT NULL,
          department TEXT NOT NULL,
          preferred_genres TEXT, -- Comma-separated list (e.g. "공포,추리")
          preferred_regions TEXT, -- Comma-separated list (e.g. "강남,홍대")
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `, (err) => { if (err) reject(err); });

      // 2. Matching Requests Table
      db.run(`
        CREATE TABLE IF NOT EXISTS matching_requests (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          date TEXT NOT NULL, -- YYYY-MM-DD
          theme TEXT NOT NULL,
          region TEXT NOT NULL,
          time_slot TEXT NOT NULL,
          status TEXT DEFAULT 'waiting', -- 'waiting', 'matched'
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `, (err) => { if (err) reject(err); });

      // 3. Chats Table (Rooms)
      db.run(`
        CREATE TABLE IF NOT EXISTS chats (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          date TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `, (err) => { if (err) reject(err); });

      // 4. Chat Members Table
      db.run(`
        CREATE TABLE IF NOT EXISTS chat_members (
          chat_id INTEGER NOT NULL,
          user_id INTEGER NOT NULL,
          PRIMARY KEY (chat_id, user_id),
          FOREIGN KEY(chat_id) REFERENCES chats(id) ON DELETE CASCADE,
          FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `, (err) => { if (err) reject(err); });

      // 5. Chat Messages Table
      db.run(`
        CREATE TABLE IF NOT EXISTS chat_messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          chat_id INTEGER NOT NULL,
          user_id INTEGER NOT NULL,
          content TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY(chat_id) REFERENCES chats(id) ON DELETE CASCADE,
          FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `, (err) => { if (err) reject(err); });

      // 6. Completed Themes Table (History)
      db.run(`
        CREATE TABLE IF NOT EXISTS completed_themes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          theme_name TEXT NOT NULL,
          completed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `, (err) => { if (err) reject(err); });

      // 7. Themes Table (Seed Data for Theme Search)
      db.run(`
        CREATE TABLE IF NOT EXISTS themes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT UNIQUE NOT NULL,
          genre TEXT NOT NULL,
          region TEXT NOT NULL,
          difficulty INTEGER NOT NULL,
          description TEXT
        )
      `, (err) => {
        if (err) {
          reject(err);
        } else {
          // Insert Seed Themes
          const seedThemes = [
            // 홍대 테마
            ['인형괴담', '공포', '홍대', 4, '어두운 방 안에서 들려오는 인형의 울음소리...'],
            ['비밀의 비밀', '추리', '홍대', 3, '명탐정이 되어 숨겨진 보물을 찾아라!'],
            ['라라랜드의 꿈', '감성', '홍대', 2, '낭만적인 음악과 사랑스러운 이야기.'],
            ['빅뱅 이론', '코믹', '홍대', 3, '괴짜 과학자들의 연구실을 탈출하라!'],
            // 강남 테마
            ['호러 하우스', '공포', '강남', 5, '버려진 대저택의 저주를 풀고 생존하세요.'],
            ['셜록: 살인 사건', '추리', '강남', 4, '밀실에서 벌어진 살인사건의 범인을 검거하라.'],
            ['기억의 숲', '감성', '강남', 3, '잃어버린 기억을 찾아 숲속을 탐험합니다.'],
            ['바보 삼형제', '코믹', '강남', 2, '폭소 만발, 좌충우돌 탈출 소동!'],
            // 신촌 테마
            ['네크로맨서', '공포', '신촌', 4, '어둠의 마법을 부리는 마법사의 흑마술 연구실.'],
            ['엘리베이터 살인마', '추리', '신촌', 4, '멈춰버린 엘리베이터 안, 범인은 누구인가?'],
            ['우리의 밤은 당신의 낮보다 아름답다', '감성', '신촌', 2, '따스한 야경을 보며 나누는 감동 스토리.'],
            // 대학로 테마
            ['좀비 아포칼립스', '공포', '대학로', 5, '좀비 바이러스 치료제를 찾아 살아남아라.'],
            ['루팡의 보물상자', '추리', '대학로', 3, '괴도 루팡이 남겨둔 철벽 보안의 상자를 열어라.'],
            ['첫사랑 소나타', '감성', '대학로', 2, '그 시절 우리가 사랑했던 풋풋한 멜로디.']
          ];

          const stmt = db.prepare(`
            INSERT OR IGNORE INTO themes (title, genre, region, difficulty, description)
            VALUES (?, ?, ?, ?, ?)
          `);

          seedThemes.forEach((theme) => {
            stmt.run(theme);
          });

          stmt.finalize((finalizeErr) => {
            if (finalizeErr) reject(finalizeErr);
            else resolve();
          });
        }
      });
    });
  });
}

module.exports = {
  db,
  initDb,
  DB_PATH
};
