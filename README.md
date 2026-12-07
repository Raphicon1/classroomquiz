# Classroom Quiz & Poll App (Desktop MVP)

A desktop Classroom Quiz & Poll application built with **Electron + Express + Socket.IO**.

## Features (MVP)
- Teacher dashboard (desktop window) to create quiz/poll sessions
- Multiple-choice questions with 2-6 options
- **Import questions from `.txt` or `.docx` files** using a template format
- Downloadable TXT question template
- Session join code + shareable join link
- Students join from a browser (same network) using code/link
- Real-time live results (Socket.IO)
- Teacher controls: launch question, next/previous, end session

## Project Structure
- `main.js` - Electron main process (starts local server and opens desktop window)
- `server.js` - Express + Socket.IO backend/API
- `public/teacher.html` - Teacher dashboard UI
- `public/student.html` - Student join/answer UI
- `public/teacher.js` / `public/student.js` - Frontend logic
- `public/styles.css` - Shared styles

## Prerequisites
- Node.js (v18+ recommended)
- npm

## Install
```bash
npm install
```

## Run (Desktop App)
```bash
npm start
```
This launches the Electron desktop app and opens the teacher dashboard.

## Run (Web Server Mode)
```bash
npm run server
```
Then open:
- Teacher: `http://localhost:3000/teacher.html`
- Student: `http://localhost:3000/student.html?code=SESSIONCODE`

## How to Use
1. Start the app (`npm start`).
2. Create a session (title + questions/options) and click **Create Session**.
3. Share the **join code** or **student join link** with students.
4. Students open the link, enter their name, and join.
5. Click **Show / Launch Question** to go live.
6. Watch responses update in real time.
7. Use **Next/Previous** to move through questions and **End Session** when finished.

## Notes
- This MVP stores sessions in memory (data resets when the app/server stops).
- For students on other devices to join, they must be on the same network as the teacher's machine.
- The app displays a LAN join URL when a session is created.

## Possible Next Improvements
- Persistent storage (SQLite)
- Authentication (teacher accounts)
- More question types (true/false, short answer, word cloud)
- Export results (CSV/PDF)
- Student answer locking/timers per question
- Anonymous poll mode
- LMS integrations (Google Classroom/Moodle)
