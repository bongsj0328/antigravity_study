const assert = require('assert');
const sqlite3 = require('sqlite3').verbose();
const { calculateScore, findBestTrio, runMatching } = require('./matching_engine');

// Test Suite
async function testMatchingEngine() {
  console.log('--------------------------------------------------');
  console.log('[Test] Running Matching Engine Unit Tests...');
  console.log('--------------------------------------------------');

  // 1. Test Similarity Score Calculation
  try {
    const reqA = {
      theme: '인형괴담',
      region: '홍대',
      time_slot: '오전',
      preferred_genres: '공포,추리',
      preferred_regions: '홍대,신촌'
    };

    const reqB = {
      theme: '인형괴담',
      region: '홍대',
      time_slot: '오전',
      preferred_genres: '공포,액션',
      preferred_regions: '홍대,강남'
    };

    const score = calculateScore(reqA, reqB);
    // Theme Match (3) + Region Match (2) + Time Match (1) + Genre Intersection '공포' (1) + Region Intersection '홍대' (1) = 8
    console.log(`[Test 1] Similarity Score: ${score} (Expected: 8)`);
    assert.strictEqual(score, 8);
    console.log('✔️ Test 1 Passed!');
  } catch (err) {
    console.error('❌ Test 1 Failed:', err);
    process.exit(1);
  }

  // 2. Test Combination Search & Matching in Database
  const testDb = new sqlite3.Database(':memory:');
  
  try {
    // Setup tables in memory DB
    await new Promise((resolve, reject) => {
      testDb.serialize(() => {
        testDb.run(`
          CREATE TABLE users (
            id INTEGER PRIMARY KEY,
            name TEXT,
            preferred_genres TEXT,
            preferred_regions TEXT,
            username TEXT, password TEXT, student_number TEXT, department TEXT
          )
        `);
        testDb.run(`
          CREATE TABLE matching_requests (
            id INTEGER PRIMARY KEY,
            user_id INTEGER,
            date TEXT,
            theme TEXT,
            region TEXT,
            time_slot TEXT,
            status TEXT DEFAULT 'waiting'
          )
        `);
        testDb.run(`
          CREATE TABLE chats (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
          )
        `);
        testDb.run(`
          CREATE TABLE chat_members (
            chat_id INTEGER,
            user_id INTEGER,
            PRIMARY KEY(chat_id, user_id)
          )
        `);
        testDb.run(`
          CREATE TABLE chat_messages (
            id INTEGER PRIMARY KEY,
            chat_id INTEGER,
            user_id INTEGER,
            content TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
          )
        `, (err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    });

    // Seed test users (6 users) and requests sequentially
    console.log('[Test 2] Seeding data sequentially...');
    await new Promise((resolve, reject) => {
      testDb.serialize(() => {
        const userStmt = testDb.prepare(`
          INSERT INTO users (id, name, preferred_genres, preferred_regions, username, password, student_number, department)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        
        const seedUsers = [
          [1, '부원1', '공포,추리', '홍대', 'user1', '1', '1', '1'],
          [2, '부원2', '공포,추리', '홍대,강남', 'user2', '2', '2', '2'],
          [3, '부원3', '공포', '홍대', 'user3', '3', '3', '3'],
          [4, '부원4', '감성', '대학로', 'user4', '4', '4', '4'],
          [5, '부원5', '감성,코믹', '대학로,강남', 'user5', '5', '5', '5'],
          [6, '부원6', '감성', '대학로', 'user6', '6', '6', '6']
        ];
        
        seedUsers.forEach(u => userStmt.run(u));
        userStmt.finalize();

        const dateStr = '2026-07-01';
        const reqStmt = testDb.prepare(`
          INSERT INTO matching_requests (id, user_id, date, theme, region, time_slot)
          VALUES (?, ?, ?, ?, ?, ?)
        `);
        
        const seedRequests = [
          [1, 1, dateStr, '인형괴담', '홍대', '오전'],
          [2, 2, dateStr, '인형괴담', '홍대', '오전'],
          [3, 3, dateStr, '인형괴담', '홍대', '오전'],
          [4, 4, dateStr, '셜록', '강남', '저녁'],
          [5, 5, dateStr, '셜록', '강남', '저녁'],
          [6, 6, dateStr, '셜록', '강남', '저녁']
        ];

        seedRequests.forEach(r => reqStmt.run(r));
        reqStmt.finalize((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    });

    // Execute matching engine on this mock database
    console.log('[Test 2] Running runMatching on test database...');
    const result = await runMatching(testDb, null);

    console.log(`[Test 2] Matched Candidates Count: ${result.matchedCount}`);
    assert.strictEqual(result.matchedCount, 6);
    assert.strictEqual(result.newChatsCreated.length, 2);

    // Verify correct grouping
    // Team 1 members should be users [1, 2, 3]
    // Team 2 members should be users [4, 5, 6]
    const chat1Members = result.newChatsCreated[0].userIds.sort();
    const chat2Members = result.newChatsCreated[1].userIds.sort();

    console.log(`[Test 2] Team 1 User IDs: [${chat1Members.join(', ')}] (Expected: [1, 2, 3])`);
    console.log(`[Test 2] Team 2 User IDs: [${chat2Members.join(', ')}] (Expected: [4, 5, 6])`);

    assert.deepStrictEqual(chat1Members, [1, 2, 3]);
    assert.deepStrictEqual(chat2Members, [4, 5, 6]);

    console.log('✔️ Test 2 Passed!');
  } catch (err) {
    console.error('❌ Test 2 Failed:', err);
    process.exit(1);
  } finally {
    testDb.close();
  }

  console.log('--------------------------------------------------');
  console.log('🎉 ALL UNIT TESTS PASSED SUCCESSFULLY!');
  console.log('--------------------------------------------------');
}

testMatchingEngine();
