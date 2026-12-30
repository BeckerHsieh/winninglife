// Builds video-quiz.json: which QB108 questions belong to which lecture video.
// Re-run after the official app downloads new courses or questions, then restart the server.
//
// Usage: node build-video-quiz.js   (needs Node 22.5+ for node:sqlite)
//
// Matching, best first ("level"):
//   1 direct  - Question.RefCourse names this video
//   2 ref     - CourseReference links this video to another video that has direct questions
//   3 topic   - questions from the same course topic (Question.TopicIDs)
//
// The app databases also hold account data, so the decrypted copies live in a temp
// folder that is removed before exit, and only course names and question IDs are kept.

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { DatabaseSync } = require("node:sqlite");

const OUT = path.join(__dirname, "video-quiz.json");
const APPS = { junior: "E:\\StudyExpertII", senior: "F:\\GrandExpertII" };
// SystemModule.Initialize in the app: SQLCipher 3, 4000 KDF iterations.
const PASSWORD = "2014040119680402197502221973050419790623";

function decryptDb(src, dst) {
  const data = fs.readFileSync(src);
  const PAGE = 1024, RESERVE = 48;
  const key = crypto.pbkdf2Sync(PASSWORD, data.subarray(0, 16), 4000, 32, "sha1");
  const out = [Buffer.from("SQLite format 3\0")];
  for (let off = 0; off < data.length; off += PAGE) {
    const page = data.subarray(off, off + PAGE);
    const d = crypto.createDecipheriv("aes-256-cbc", key, page.subarray(PAGE - RESERVE, PAGE - RESERVE + 16));
    d.setAutoPadding(false);
    const plain = Buffer.concat([d.update(page.subarray(off === 0 ? 16 : 0, PAGE - RESERVE)), d.final()]);
    if (off === 0 && (plain.readUInt16BE(0) !== PAGE || plain[4] !== RESERVE)) throw new Error("wrong database key: " + src);
    out.push(plain, Buffer.alloc(RESERVE));
  }
  fs.writeFileSync(dst, Buffer.concat(out));
  return new DatabaseSync(dst, { readOnly: true });
}

function add(map, key, value) {
  let set = map.get(key);
  if (!set) map.set(key, (set = new Set()));
  set.add(value);
}

function buildTrack(appRoot, tmp) {
  const dataDir = path.join(appRoot, "Data");
  const names = fs.readdirSync(dataDir);
  const qbName = names.find((n) => /QB108\.db$/i.test(n));
  const mainName = names.find((n) => /108\.db$/i.test(n) && n !== qbName);
  const main = decryptDb(path.join(dataDir, mainName), path.join(tmp, "main.db"));
  const qb = decryptDb(path.join(dataDir, qbName), path.join(tmp, "qb.db"));
  try {
    // Only offer questions whose page is actually on disk.
    const onDisk = new Map(); // upper-case id -> "SUBJECT/FILEID"
    const qbRoot = path.join(appRoot, "QB108");
    for (const subject of fs.readdirSync(qbRoot, { withFileTypes: true })) {
      if (!subject.isDirectory() || subject.name === "js") continue;
      for (const f of fs.readdirSync(path.join(qbRoot, subject.name))) {
        if (/\.html$/i.test(f)) onDisk.set(f.slice(0, -5).toUpperCase(), `${subject.name}/${f.slice(0, -5)}`);
      }
    }

    const byCourse = new Map(), byTopic = new Map();
    for (const q of qb.prepare("SELECT QuestionID, RefCourse, TopicIDs FROM Question").all()) {
      const file = onDisk.get(String(q.QuestionID).toUpperCase());
      if (!file) continue;
      // RefCourse looks like "JCE101001CC01-0/JCE104002CB01-563" (course-second).
      for (const ref of (q.RefCourse || "").split("/")) {
        const course = ref.split("-")[0].trim().toUpperCase();
        if (course) add(byCourse, course, file);
      }
      for (const m of (q.TopicIDs || "").matchAll(/\d+/g)) add(byTopic, Number(m[0]), file);
    }

    const references = new Map();
    for (const r of main.prepare("SELECT CourseID, RefCourseID FROM CourseReference").all()) {
      add(references, r.CourseID.toUpperCase(), r.RefCourseID.toUpperCase());
    }

    const courses = new Map();
    for (const c of main.prepare("SELECT CourseID, CourseName, TopicID FROM Course").all()) {
      const id = c.CourseID.toUpperCase();
      if (!courses.has(id)) courses.set(id, { name: c.CourseName, topics: new Set() });
      courses.get(id).topics.add(c.TopicID);
    }

    const union = (map, keys) => new Set([...keys].flatMap((k) => [...(map.get(k) || [])]));
    const result = {};
    const counts = [0, 0, 0, 0];
    for (const [id, c] of courses) {
      let level = 1;
      let questions = byCourse.get(id) || new Set();
      if (!questions.size) { level = 2; questions = union(byCourse, references.get(id) || []); }
      if (!questions.size) { level = 3; questions = union(byTopic, c.topics); }
      if (!questions.size) level = 0;
      counts[level]++;
      result[id] = { name: c.name, level, questions: [...questions] };
    }
    console.log(`  courses: ${courses.size} (direct ${counts[1]}, referenced ${counts[2]}, same topic ${counts[3]}, none ${counts[0]})`);
    return result;
  } finally {
    main.close();
    qb.close();
  }
}

// Keep a previously built track if its drive is not connected this time.
const output = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : {};
for (const [track, appRoot] of Object.entries(APPS)) {
  if (!fs.existsSync(path.join(appRoot, "Data"))) {
    console.log(`${track}: ${appRoot}\\Data not found, skipped`);
    continue;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vq-"));
  try {
    console.log(`${track}:`);
    output[track] = buildTrack(appRoot, tmp);
  } catch (e) {
    console.error(`${track}: failed - ${e.message}`);
    process.exitCode = 1;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
fs.writeFileSync(OUT, JSON.stringify(output));
console.log("wrote " + OUT);
