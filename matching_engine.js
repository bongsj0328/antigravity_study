/**
 * University Escape Matching Engine (대학탈출기 매칭 엔진)
 * 
 * - 날짜가 동일한 신청자들을 대상으로 가중치 매칭을 수행합니다.
 * - 가중치 점수 계산 요소:
 *   1. 신청 시 작성한 희망 테마 일치 여부 (+3점)
 *   2. 신청 시 작성한 희망 장소(지역) 일치 여부 (+2점)
 *   3. 신청 시 작성한 희망 시간대 일치 여부 (+1점)
 *   4. 프로필의 선호 장르 교집합 수 (개당 +1점)
 *   5. 프로필의 선호 지역 교집합 수 (개당 +1점)
 */

// Helper to calculate similarity score between two applicants
function calculateScore(reqA, reqB) {
  let score = 0;

  // 1. Theme Match
  if (reqA.theme && reqB.theme && reqA.theme.trim().toLowerCase() === reqB.theme.trim().toLowerCase()) {
    score += 3;
  }

  // 2. Region Match
  if (reqA.region && reqB.region && reqA.region.trim() === reqB.region.trim()) {
    score += 2;
  }

  // 3. Time Slot Match
  if (reqA.time_slot && reqB.time_slot && reqA.time_slot.trim() === reqB.time_slot.trim()) {
    score += 1;
  }

  // 4. Preferred Genres (from Profile)
  const genresA = reqA.preferred_genres ? reqA.preferred_genres.split(',').map(g => g.trim()) : [];
  const genresB = reqB.preferred_genres ? reqB.preferred_genres.split(',').map(g => g.trim()) : [];
  const commonGenres = genresA.filter(g => genresB.includes(g));
  score += commonGenres.length;

  // 5. Preferred Regions (from Profile)
  const regionsA = reqA.preferred_regions ? reqA.preferred_regions.split(',').map(r => r.trim()) : [];
  const regionsB = reqB.preferred_regions ? reqB.preferred_regions.split(',').map(r => r.trim()) : [];
  const commonRegions = regionsA.filter(r => regionsB.includes(r));
  score += commonRegions.length;

  return score;
}

// Perform match try for a specific date group
function findBestTrio(requests) {
  const n = requests.length;
  if (n < 3) return null;

  let bestScore = -1;
  let bestCombination = [];

  // Generate all 3-combinations (N C 3)
  for (let i = 0; i < n - 2; i++) {
    for (let j = i + 1; j < n - 1; j++) {
      for (let k = j + 1; k < n; k++) {
        const req1 = requests[i];
        const req2 = requests[j];
        const req3 = requests[k];

        // Total group score is the sum of pairwise similarities
        const groupScore = 
          calculateScore(req1, req2) + 
          calculateScore(req2, req3) + 
          calculateScore(req3, req1);

        if (groupScore > bestScore) {
          bestScore = groupScore;
          bestCombination = [req1, req2, req3];
        }
      }
    }
  }

  return {
    combination: bestCombination,
    score: bestScore
  };
}

// Main matching scheduler function
function runMatching(db, io) {
  return new Promise((resolve, reject) => {
    // 1. Fetch all waiting matching requests along with user profile details
    const query = `
      SELECT mr.*, u.name, u.preferred_genres, u.preferred_regions 
      FROM matching_requests mr
      JOIN users u ON mr.user_id = u.id
      WHERE mr.status = 'waiting'
    `;

    db.all(query, [], async (err, requests) => {
      if (err) {
        console.error('[Matching Engine] Error fetching requests:', err);
        return reject(err);
      }

      if (requests.length < 3) {
        // Not enough total candidates to form even a single group
        return resolve({ matchedCount: 0 });
      }

      // Group by date
      const dateGroups = {};
      requests.forEach(req => {
        if (!dateGroups[req.date]) {
          dateGroups[req.date] = [];
        }
        dateGroups[req.date].push(req);
      });

      let matchedCount = 0;
      const newChatsCreated = [];

      // Process each date group
      for (const date of Object.keys(dateGroups)) {
        let groupCandidates = dateGroups[date];

        // Keep matching trios from this date until less than 3 remain
        while (groupCandidates.length >= 3) {
          const matchResult = findBestTrio(groupCandidates);
          if (!matchResult) break;

          const trio = matchResult.combination;
          const userIds = trio.map(c => c.user_id);
          const requestIds = trio.map(c => c.id);

          try {
            // Establish Match transactionally
            await new Promise((resTx, rejTx) => {
              db.serialize(() => {
                db.run('BEGIN TRANSACTION');

                // Update request statuses
                db.run(`
                  UPDATE matching_requests 
                  SET status = 'matched' 
                  WHERE id IN (?, ?, ?)
                `, requestIds, (updateErr) => {
                  if (updateErr) return rejTx(updateErr);
                });

                // Create chat room
                db.run(`
                  INSERT INTO chats (date) VALUES (?)
                `, [date], function(chatErr) {
                  if (chatErr) return rejTx(chatErr);
                  const chatId = this.lastID;

                  // Insert chat members
                  const memberStmt = db.prepare(`
                    INSERT INTO chat_members (chat_id, user_id) VALUES (?, ?)
                  `);
                  userIds.forEach(uid => {
                    memberStmt.run([chatId, uid]);
                  });

                  memberStmt.finalize((finalizeErr) => {
                    if (finalizeErr) return rejTx(finalizeErr);

                    // Insert system greeting message
                    db.run(`
                      INSERT INTO chat_messages (chat_id, user_id, content)
                      VALUES (?, 0, ?)
                    `, [chatId, '대학탈출기 알림: 3인 매칭이 성사되었습니다! 이 대화방에서 예약할 테마, 장소, 시간을 조율해 주세요.'], (msgErr) => {
                      if (msgErr) return rejTx(msgErr);

                      db.run('COMMIT', (commitErr) => {
                        if (commitErr) {
                          db.run('ROLLBACK');
                          return rejTx(commitErr);
                        }
                        newChatsCreated.push({
                          chatId,
                          userIds,
                          date,
                          names: trio.map(c => c.name),
                          score: matchResult.score
                        });
                        resTx();
                      });
                    });
                  });
                });
              });
            });

            // Remove matched users from candidate pool for subsequent matches
            groupCandidates = groupCandidates.filter(c => !userIds.includes(c.user_id));
            matchedCount += 3;

          } catch (txErr) {
            console.error('[Matching Engine] Transaction failed for trio:', txErr);
            break;
          }
        }
      }

      // If matches were made, notify active users via Socket.io
      if (newChatsCreated.length > 0 && io) {
        newChatsCreated.forEach(chat => {
          console.log(`[Matching Engine] Match Success! Chat #${chat.chatId} for date ${chat.date}. Members: ${chat.names.join(', ')} (Score: ${chat.score})`);
          chat.userIds.forEach(uid => {
            io.to(`user_${uid}`).emit('match_success', {
              chatId: chat.chatId,
              date: chat.date,
              members: chat.names
            });
          });
        });
      }

      resolve({ matchedCount, newChatsCreated });
    });
  });
}

module.exports = {
  calculateScore,
  findBestTrio,
  runMatching
};
