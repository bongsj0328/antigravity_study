const fs = require('fs');
const path = require('path');
const csvParser = require('csv-parser');
const createCsvWriter = require('csv-writer').createObjectCsvWriter;
const bcrypt = require('bcryptjs');

const CSV_PATH = path.join(__dirname, 'data', 'applicants.csv');

// 1. Sync from DB to CSV (Export)
function syncDbToCsv(db) {
  return new Promise((resolve, reject) => {
    db.all(`
      SELECT id, username, name, student_number, department, preferred_genres, preferred_regions, created_at
      FROM users
    `, [], (err, rows) => {
      if (err) {
        return reject(err);
      }

      const csvWriter = createCsvWriter({
        path: CSV_PATH,
        header: [
          { id: 'id', title: 'ID' },
          { id: 'username', title: 'Username' },
          { id: 'name', title: 'Name' },
          { id: 'student_number', title: 'StudentNumber' },
          { id: 'department', title: 'Department' },
          { id: 'preferred_genres', title: 'PreferredGenres' },
          { id: 'preferred_regions', title: 'PreferredRegions' },
          { id: 'created_at', title: 'CreatedAt' }
        ]
      });

      // Map rows to match CSV header ids
      const records = rows.map(row => ({
        id: row.id,
        username: row.username,
        name: row.name,
        student_number: row.student_number,
        department: row.department,
        preferred_genres: row.preferred_genres || '',
        preferred_regions: row.preferred_regions || '',
        created_at: row.created_at
      }));

      csvWriter.writeRecords(records)
        .then(() => {
          console.log(`[CSV Sync] DB successfully synchronized to CSV: ${CSV_PATH}`);
          resolve(CSV_PATH);
        })
        .catch(writeErr => reject(writeErr));
    });
  });
}

// 2. Sync from CSV to DB (Import)
// This will parse an uploaded CSV and insert or update users in the SQLite database.
function syncCsvToDb(db, uploadedCsvPath) {
  return new Promise((resolve, reject) => {
    const results = [];
    fs.createReadStream(uploadedCsvPath)
      .pipe(csvParser())
      .on('data', (data) => {
        // Headers mapping in csv: ID, Username, Name, StudentNumber, Department, PreferredGenres, PreferredRegions
        // Clean keys just in case of BOM or spaces
        const cleanedData = {};
        Object.keys(data).forEach(key => {
          cleanedData[key.trim()] = data[key].trim();
        });
        results.push(cleanedData);
      })
      .on('end', async () => {
        try {
          db.serialize(async () => {
            db.run('BEGIN TRANSACTION');

            const insertOrUpdateStmt = db.prepare(`
              INSERT INTO users (username, password, name, student_number, department, preferred_genres, preferred_regions)
              VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(username) DO UPDATE SET
                name = excluded.name,
                student_number = excluded.student_number,
                department = excluded.department,
                preferred_genres = excluded.preferred_genres,
                preferred_regions = excluded.preferred_regions
            `);

            for (const record of results) {
              const username = record.Username || record.username;
              const name = record.Name || record.name;
              const studentNumber = record.StudentNumber || record.student_number || '';
              const department = record.Department || record.department || '';
              const preferredGenres = record.PreferredGenres || record.preferred_genres || '';
              const preferredRegions = record.PreferredRegions || record.preferred_regions || '';

              if (!username || !name) continue; // Skip invalid rows

              // If it's a new user, password defaults to student number (or '123456' if student number is empty)
              const defaultPassword = studentNumber ? studentNumber.toString() : '123456';
              const hashedPassword = await bcrypt.hash(defaultPassword, 10);

              // We use INSERT OR IGNORE / INSERT ON CONFLICT depending on sqlite version support.
              // Node-sqlite3 supports INSERT ... ON CONFLICT starting from SQLite 3.24.0.
              // To be safe and compatible with all sqlite3 installations, we can also check if user exists first.
            }

            // Let's rewrite the loop with explicit select to avoid ON CONFLICT compatibility issues with very old sqlite3 versions
            for (const record of results) {
              const username = record.Username || record.username;
              const name = record.Name || record.name;
              const studentNumber = record.StudentNumber || record.student_number || '';
              const department = record.Department || record.department || '';
              const preferredGenres = record.PreferredGenres || record.preferred_genres || '';
              const preferredRegions = record.PreferredRegions || record.preferred_regions || '';

              if (!username || !name) continue;

              await new Promise((res, rej) => {
                db.get('SELECT id, password FROM users WHERE username = ?', [username], async (err, row) => {
                  if (err) return rej(err);

                  if (row) {
                    // Update user (Keep old password)
                    db.run(`
                      UPDATE users 
                      SET name = ?, student_number = ?, department = ?, preferred_genres = ?, preferred_regions = ?
                      WHERE username = ?
                    `, [name, studentNumber, department, preferredGenres, preferredRegions, username], (updateErr) => {
                      if (updateErr) rej(updateErr);
                      else res();
                    });
                  } else {
                    // Insert new user
                    const defaultPassword = studentNumber ? studentNumber.toString() : '123456';
                    const hashedPassword = await bcrypt.hash(defaultPassword, 10);
                    db.run(`
                      INSERT INTO users (username, password, name, student_number, department, preferred_genres, preferred_regions)
                      VALUES (?, ?, ?, ?, ?, ?, ?)
                    `, [username, hashedPassword, name, studentNumber, department, preferredGenres, preferredRegions], (insertErr) => {
                      if (insertErr) rej(insertErr);
                      else res();
                    });
                  }
                });
              });
            }

            db.run('COMMIT', async (commitErr) => {
              if (commitErr) {
                db.run('ROLLBACK');
                return reject(commitErr);
              }

              // After import completes, write back to primary applicants.csv to maintain sync
              try {
                await syncDbToCsv(db);
                resolve(results.length);
              } catch (syncErr) {
                reject(syncErr);
              }
            });
          });
        } catch (err) {
          db.run('ROLLBACK');
          reject(err);
        }
      })
      .on('error', (err) => reject(err));
  });
}

module.exports = {
  syncDbToCsv,
  syncCsvToDb,
  CSV_PATH
};
