"use strict";
/* In a plain browser (no Tauri) this in-memory backend lets the UI be previewed. */

// ───────────────────────── browser-preview mock backend ─────────────────────────
const Mock = {
  empty: () => ({ version: 1, settings: { lang: "ar", theme: "midnight", userName: "", university: "", onboarded: false, dailyMinutes: 240, restDays: [], animations: true }, subjects: [], lectures: [], exams: [], doneSessions: [] }),
  load() {
    if (this.d) return this.d;
    try { this.d = JSON.parse(localStorage.getItem("muthakir-mock")); } catch {}
    return (this.d ||= this.empty());
  },
  save() { try { localStorage.setItem("muthakir-mock", JSON.stringify(this.d)); } catch {} },
  id: () => Math.random().toString(36).slice(2, 14),
  endSkill(d, id, minutes) {
    const s = d.skills.find((x) => x.id === id && x.runningSince);
    if (!s) return null;
    const measured = Math.max(0, Date.now() - s.runningSince) / 60000;
    const m = Math.min(minutes ?? measured, measured);
    const since = s.runningSince; s.runningSince = 0;
    if (m < 0.5) return null;
    const n = { id: this.id(), skillId: id, start: since, minutes: Math.round(m * 10) / 10 }; d.skillSessions.push(n); return n;
  },
  async invoke(cmd, a) {
    const d = this.load();
    const r = (() => {
      switch (cmd) {
        case "get_state":
          d.lectures.forEach((l) => { l.status ||= l.done ? "mastered" : "new"; l.links ||= []; });
          d.cheats ||= []; d.questions ||= []; d.annotations ||= []; d.reading ||= {}; d.focus ||= [];
          d.subjects.forEach((s) => { s.tracking ||= { absences: [], warnAt: 0, limit: 0, total: 100, finalMax: 60, passMark: 50, grades: [] }; });
          d.classes ||= []; d.attendance ||= {}; d.reminded ||= {}; d.progress ||= {}; d.videoNotes ||= []; d.skills ||= []; d.skillSessions ||= [];
          d.settings = { reminders: true, classLead: 10, studyReminder: "20:00", examReminderDays: [3, 1], closeToTray: true, gpaScale: "percent", sounds: true, tourDone: false, college: "", department: "", stage: 0, avatar: "", avatarColor: "#7c6cff", alarmTone: "bell", alarmVolume: 0.7, studyAlarm: true, level: "university", section: "", branch: "", prepReminder: "19:00", ...d.settings };
          d.alarms ||= [];
          if (!d.semesters?.length) d.semesters = [{ id: "sem1", name: d.settings.lang === "en" ? "Current semester" : "الفصل الحالي", archived: false, created: Date.now() }];
          d.subjects.forEach((s) => { if (!d.semesters.some((m) => m.id === s.semesterId)) s.semesterId = d.semesters.filter((m) => !m.archived).pop()?.id || d.semesters[0].id; s.credits ??= 0; s.finalGrade ??= null; });
          return structuredClone(d);
        case "upsert_class": {
          const i = d.classes.findIndex((c) => c.id === a.slot.id && a.slot.id);
          if (i >= 0) { d.classes[i] = { ...a.slot, created: d.classes[i].created }; return d.classes[i]; }
          const n = { ...a.slot, id: this.id(), created: Date.now() - 3 * 864e5 }; d.classes.push(n); return n;
        }
        case "delete_class": d.classes = d.classes.filter((c) => c.id !== a.id); return null;
        case "set_attendance": {
          const key = `${a.date}|${a.slotId}`, c = d.classes.find((x) => x.id === a.slotId), s = d.subjects.find((x) => x.id === c.subjectId), aid = `att-${a.date}-${a.slotId}`;
          if (a.value) d.attendance[key] = a.value; else delete d.attendance[key];
          s.tracking.absences = s.tracking.absences.filter((x) => x.id !== aid);
          if (a.value === "absent") s.tracking.absences.push({ id: aid, date: a.date, note: "من الجدول الأسبوعي", excused: false });
          return null;
        }
        case "upsert_semester": {
          const m = d.semesters.find((x) => x.id === a.semester.id && a.semester.id);
          if (m) return Object.assign(m, { name: a.semester.name, archived: a.semester.archived, stage: a.semester.stage || 0, ministerial: !!a.semester.ministerial });
          if (a.archiveOthers) d.semesters.forEach((x) => (x.archived = true));
          const n = { ...a.semester, id: this.id(), archived: false, created: Date.now() }; d.semesters.push(n); return n;
        }
        case "delete_semester": if (d.subjects.some((s) => s.semesterId === a.id)) throw "semester has subjects"; d.semesters = d.semesters.filter((m) => m.id !== a.id); return null;
        case "set_subject_grade": Object.assign(d.subjects.find((s) => s.id === a.subjectId), { semesterId: a.semesterId, credits: a.credits, finalGrade: a.finalGrade }, a.marks ? { marks: a.marks } : {}); return null;
        case "startup_hidden": return false;
        case "upsert_video_note": { d.videoNotes ||= []; const e = d.videoNotes.find((x) => x.id === a.note.id && a.note.id); if (e) { e.text = a.note.text; return e; } const n = { ...a.note, id: this.id(), created: Date.now(), image: a.image ? "data:image/jpeg;base64," + a.image : "" }; d.videoNotes.push(n); return n; }
        case "delete_video_note": d.videoNotes = (d.videoNotes || []).filter((x) => x.id !== a.id); return null;
        case "set_progress": { d.progress ||= {}; const p = (d.progress[a.key] ||= {}); Object.assign(p, { pos: a.pos, total: a.total, updated: Date.now() }); if (a.done != null) p.done = a.done; if (a.asked != null) p.asked = a.asked; return null; }
        case "office_to_pdf": throw "no office in the browser preview";
        case "docx_html": return "<h1 dir='auto'>Lecture 2 — Sampling</h1>" + Array.from({ length: 40 }, (_, i) => `<p dir="auto">Paragraph ${i + 1}: the sampling theorem says a signal must be sampled at least twice its highest frequency.</p>`).join("");
        case "pptx_deck": return { w: 960, h: 540, slides: Array.from({ length: 6 }, (_, i) => ({ bg: i % 2 ? "#102a43" : "#ffffff", bgImage: "", title: "Slide " + (i + 1), skipped: i === 3 ? 1 : 0, items: [
          { kind: "shape", x: 80, y: 70, w: 12, h: 20, fill: "#f59e0b", line: "", geom: "ellipse", paras: [], rows: [], src: "" },
          { kind: "text", x: 6, y: 6, w: 88, h: 18, fill: "", anchor: "ctr", sz: 40, title: true, paras: [{ lvl: 0, align: "", rtl: false, bullet: false, runs: [{ t: "Pulse Code Modulation " + (i + 1), b: true, i: false, sz: 0, color: "", br: false }] }], src: "", rows: [] },
          { kind: "text", x: 6, y: 28, w: 88, h: 60, fill: "", anchor: "t", sz: 24, title: false, paras: ["Sampling", "Quantization", "Encoding", "تضمين الشفرة النبضية"].map((x, k) => ({ lvl: k === 3 ? 1 : 0, align: "", rtl: k === 3, bullet: true, runs: [{ t: x, b: false, i: false, sz: 0, color: k === 1 ? "#e11d48" : "", br: false }] })), src: "", rows: [] }] })) };
        case "set_timetable_image": d.timetableImage = a.path; return a.path;
        case "alarm_schedule": {
          clearTimeout(this.alarmT); const gen = (this.gen = (this.gen || 0) + 1);
          this.alarmT = setTimeout(() => this.gen === gen && Alarm.ring({ kind: a.kind, title: a.title, body: a.body, subjectId: a.subjectId || "" }), Math.max(0, a.atMs - Date.now()));
          return gen;
        }
        case "alarm_cancel": clearTimeout(this.alarmT); this.gen = (this.gen || 0) + 1; return null;
        case "upsert_alarm": {
          const i = d.alarms.findIndex((x) => x.id === a.alarm.id && a.alarm.id);
          if (i >= 0) { d.alarms[i] = a.alarm; return a.alarm; }
          const n = { ...a.alarm, id: this.id() }; d.alarms.push(n); return n;
        }
        case "delete_alarm": d.alarms = d.alarms.filter((x) => x.id !== a.id); return null;
        case "autostart_get": return !!d.autostart;
        case "autostart_set": d.autostart = a.enabled; return a.enabled;
        case "schedule_status": return { missed: 0, missedDays: 0, missedMinutes: 0 };
        case "watch_info": case "set_watch": return "C:\\Users\\you\\Downloads";
        case "pick_paths": return [];
        case "import_external": {
          const f = { id: this.id(), name: a.name, kind: "pdf", size: 1000, added: Date.now(), path: a.path };
          (a.target.lectureId ? d.lectures.find((l) => l.id === a.target.lectureId) : d.subjects.find((s) => s.id === a.target.subjectId)).files.push(f);
          return f;
        }
        case "pdf_merge": case "pdf_extract": case "images_to_pdf": {
          const f = { id: this.id(), name: a.name, kind: "pdf", size: 12345, added: Date.now(), path: (a.paths || [a.path])[0] };
          (a.target.lectureId ? d.lectures.find((l) => l.id === a.target.lectureId) : d.subjects.find((s) => s.id === a.target.subjectId)).files.push(f);
          return { file: f, pages: (a.pages || a.paths).length };
        }
        case "wifi_start": return { url: "http://192.168.1.10:8765/d/abc123", ip: "192.168.1.10", port: 8765, qr: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29" width="240" height="240"><rect width="29" height="29" fill="#fff"/>${Array.from({ length: 200 }, (_, i) => `<rect x="${(i * 7) % 25 + 2}" y="${Math.floor(i * 7 / 25) % 25 + 2}" width="1" height="1" fill="#111"/>`).join("")}</svg>` };
        case "wifi_stop": return null;
        case "redistribute": return null;
        case "save_tracking": d.subjects.find((s) => s.id === a.subjectId).tracking = a.tracking; return null;
        case "add_focus": { const n = { ...a.session, id: this.id() }; d.focus.push(n); return n; }
        case "delete_focus": d.focus = d.focus.filter((f) => f.id !== a.id); return null;
        case "upsert_skill": {
          const s = d.skills.find((x) => x.id === a.skill.id && a.skill.id);
          if (s) return Object.assign(s, { name: a.skill.name.trim(), icon: a.skill.icon, color: a.skill.color });
          const n = { ...a.skill, name: a.skill.name.trim(), id: this.id(), created: Date.now(), runningSince: 0 }; d.skills.push(n); return n;
        }
        case "delete_skill": d.skills = d.skills.filter((s) => s.id !== a.id); d.skillSessions = d.skillSessions.filter((x) => x.skillId !== a.id); return null;
        case "skill_start":
          d.skills.filter((s) => s.runningSince && s.id !== a.id).forEach((s) => this.endSkill(d, s.id));
          d.skills.forEach((s) => { if (s.id === a.id && !s.runningSince) s.runningSince = Date.now(); });
          return null;
        case "skill_stop": return this.endSkill(d, a.id, a.minutes);
        case "add_skill_time": { const n = { id: this.id(), skillId: a.skillId, start: a.start, minutes: Math.round(a.minutes * 10) / 10 }; d.skillSessions.push(n); return n; }
        case "delete_skill_session": d.skillSessions = d.skillSessions.filter((x) => x.id !== a.id); return null;
        case "focus_week": {
          const now = new Date(); const day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
          const start = new Date(day0 - ((day0.getDay() + 1) % 7) * 864e5 - a.offset * 7 * 864e5);
          const subjects = d.subjects.map((s) => {
            const days = [0, 0, 0, 0, 0, 0, 0];
            d.focus.filter((f) => f.subjectId === s.id).forEach((f) => { const i = Math.floor((new Date(new Date(f.start).toDateString()) - start) / 864e5); if (i >= 0 && i < 7) days[i] += f.minutes; });
            return { subjectId: s.id, days, minutes: days.reduce((x, y) => x + y, 0), planned: 0 };
          }).sort((x, y) => y.minutes - x.minutes);
          const today = d.focus.filter((f) => new Date(f.start).toDateString() === now.toDateString()).reduce((x, f) => x + f.minutes, 0);
          return { start: ymd(start), subjects, total: subjects.reduce((x, s) => x + s.minutes, 0), today, streak: today ? 1 : 0 };
        }
        case "upsert_cheat": {
          const i = d.cheats.findIndex((c) => c.id === a.item.id && a.item.id);
          if (i >= 0) { d.cheats[i] = { ...d.cheats[i], ...a.item }; return d.cheats[i]; }
          const n = { ...a.item, id: this.id(), created: Date.now() }; d.cheats.push(n); return n;
        }
        case "delete_cheat": d.cheats = d.cheats.filter((c) => c.id !== a.id); return null;
        case "upsert_question": {
          const i = d.questions.findIndex((q) => q.id === a.question.id && a.question.id);
          if (i >= 0) { d.questions[i] = { ...a.question, files: d.questions[i].files, solutions: d.questions[i].solutions }; return d.questions[i]; }
          const n = { ...a.question, id: this.id(), files: [], solutions: [], created: Date.now() }; d.questions.push(n); return n;
        }
        case "delete_question": d.questions = d.questions.filter((q) => q.id !== a.id); return null;
        case "upsert_annotation": {
          const i = d.annotations.findIndex((x) => x.id === a.ann.id && a.ann.id);
          if (i >= 0) { d.annotations[i] = { ...a.ann }; return d.annotations[i]; }
          const n = { ...a.ann, id: a.ann.id || this.id(), created: Date.now() }; d.annotations.push(n); return structuredClone(n);
        }
        case "sync_info": return window._sync || { paired: false, peer: "", last: 0, code: "", qr: "" };
        case "sync_enable": return (window._sync = { paired: true, peer: "", last: 0, code: "muthakir:1:x:1.1.1.1:1", qr: '<svg viewBox="0 0 10 10"><rect width="10" height="10" fill="#fff"/><rect x="2" y="2" width="6" height="6"/></svg>' });
        case "take_shared": return [];
        case "sync_now": return { got: 2, sent: 0, changed: true };
        case "yt_title": return "Video " + a.id;
        case "yt_channel": throw "preview";
        case "check_update": return window._noUpdate ? { current: "2.6.0", version: "" } : { current: "2.6.0", version: "2.7.0", notes: "## الجديد\n- **ميزة** أولى\n- ميزة ثانية", size: 29e6, page: "https://github.com", canInstall: true };
        case "install_update": throw "preview";
        case "pick_avatar": { const c = document.createElement("canvas"); c.width = 900; c.height = 600; const g = c.getContext("2d"); g.fillStyle = "#38bdf8"; g.fillRect(0, 0, 900, 600); g.fillStyle = "#f97316"; g.beginPath(); g.arc(450, 260, 150, 0, 7); g.fill(); g.fillStyle = "#16a34a"; g.fillRect(0, 480, 900, 120); return c.toDataURL(); }
        case "annotate_pdf": window._annotated = a; return a.name;
        case "delete_annotation": d.annotations = d.annotations.filter((x) => x.id !== a.id); return null;
        case "set_reading": d.reading[a.fileId] = a.page; return null;
        case "index_info": return {};
        case "target_dir": return "(browser preview)";
        case "add_link": if (!a.lectureId) { const k = { id: this.id(), url: /^https?:/.test(a.url) ? a.url : "https://" + a.url, title: a.title || a.url, added: Date.now() }; const s = d.subjects.find((x) => x.id === a.subjectId); (s.links ||= []).push(k); return k; } // fallthrough for lecture links
        case "add_link_lecture": {
          const k = { id: this.id(), url: /^https?:/.test(a.url) ? a.url : "https://" + a.url, title: a.title || a.url, added: Date.now() };
          d.lectures.find((l) => l.id === a.lectureId).links.push(k); return k;
        }
        case "remove_link": if (!a.lectureId) { const s = d.subjects.find((x) => x.id === a.subjectId); s.links = (s.links || []).filter((k) => k.id !== a.linkId); return null; }
        case "remove_link_lecture": { const l = d.lectures.find((x) => x.id === a.lectureId); l.links = l.links.filter((k) => k.id !== a.linkId); return null; }
        case "save_bytes": {
          const ext = a.name.split(".").pop(), kind = /png|jpe?g|gif|webp/.test(ext) ? "image" : "audio";
          const f = { id: this.id(), name: a.name, kind, size: Math.round(a.data.length * .75), added: Date.now(), path: `data:${kind === "image" ? "image/" + ext : "audio/webm"};base64,${a.data}` };
          if (a.target.questionId) { const q = d.questions.find((x) => x.id === a.target.questionId); (a.target.solution ? q.solutions : q.files).push(f); return f; }
          const tg = a.target.lectureId ? d.lectures.find((l) => l.id === a.target.lectureId) : d.subjects.find((s) => s.id === a.target.subjectId);
          tg.files.push(f); return f;
        }
        case "rename_file": {
          const tg = a.target.lectureId ? d.lectures.find((l) => l.id === a.target.lectureId) : d.subjects.find((s) => s.id === a.target.subjectId);
          tg.files.find((f) => f.id === a.fileId).name = a.name; return null;
        }
        case "remove_file": {
          if (a.target.questionId) { const q = d.questions.find((x) => x.id === a.target.questionId); q.files = q.files.filter((f) => f.id !== a.fileId); q.solutions = q.solutions.filter((f) => f.id !== a.fileId); return null; }
          const tg = a.target.lectureId ? d.lectures.find((l) => l.id === a.target.lectureId) : d.subjects.find((s) => s.id === a.target.subjectId);
          tg.files = tg.files.filter((f) => f.id !== a.fileId); return null;
        }
        case "save_settings": d.settings = a.settings; return null;
        case "upsert_subject": {
          const s = d.subjects.find((x) => x.id === a.subject.id && a.subject.id);
          if (s) return Object.assign(s, { name: a.subject.name, code: a.subject.code, color: a.subject.color, icon: a.subject.icon });
          const n = { ...a.subject, id: this.id(), files: [], created: Date.now() }; d.subjects.push(n); return n;
        }
        case "delete_subject": d.subjects = d.subjects.filter((s) => s.id !== a.id); d.lectures = d.lectures.filter((l) => l.subjectId !== a.id); d.exams = d.exams.filter((e) => e.subjectId !== a.id); return null;
        case "upsert_lecture": {
          const i = d.lectures.findIndex((x) => x.id === a.lecture.id && a.lecture.id);
          if (i >= 0) { d.lectures[i] = { ...a.lecture, files: d.lectures[i].files, links: d.lectures[i].links || [] }; return d.lectures[i]; }
          const n = { ...a.lecture, id: this.id(), files: [], links: [], status: a.lecture.status || "new", created: Date.now() }; d.lectures.push(n); return n;
        }
        case "delete_lecture": d.lectures = d.lectures.filter((l) => l.id !== a.id); return null;
        case "upsert_exam": {
          const i = d.exams.findIndex((x) => x.id === a.exam.id && a.exam.id);
          if (i >= 0) { d.exams[i] = a.exam; return a.exam; }
          const n = { ...a.exam, id: this.id() }; d.exams.push(n); return n;
        }
        case "delete_exam": d.exams = d.exams.filter((e) => e.id !== a.id); return null;
        case "toggle_session": { const s = new Set(d.doneSessions); const on = !s.has(a.key); on ? s.add(a.key) : s.delete(a.key); d.doneSessions = [...s]; return on; }
        case "get_schedule": return this.schedule(d);
        case "search": {
          const q = a.query.toLowerCase(), out = [];
          d.subjects.forEach((s) => s.name.toLowerCase().includes(q) && out.push({ kind: "subject", subjectId: s.id, lectureId: "", title: s.name, snippet: "" }));
          d.lectures.forEach((l) => {
            if (l.title.toLowerCase().includes(q)) out.push({ kind: "lecture", subjectId: l.subjectId, lectureId: l.id, title: l.title, snippet: "" });
            if (l.notes.toLowerCase().includes(q)) out.push({ kind: "note", subjectId: l.subjectId, lectureId: l.id, title: l.title, snippet: l.notes.slice(0, 80) });
            if (l.formulas.toLowerCase().includes(q)) out.push({ kind: "formula", subjectId: l.subjectId, lectureId: l.id, title: l.title, snippet: l.formulas.slice(0, 80) });
          });
          return out;
        }
        case "data_dir": return "(browser preview)";
        case "backup_list": return [0, 1, 2, 3].map((i) => ({ name: `auto-${i}.json`, path: `auto-${i}`, kind: i === 1 ? "restore" : "auto", modified: Date.now() - i * 864e5, size: 48000 - i * 900 }));
        case "backup_set_auto": d.settings.backupFolder = a.folder; d.settings.backupEvery = a.every; return null;
        case "pick_folder": return "C:\\Users\\Student\\OneDrive\\Muthakir";
        case "backup_run_auto": d.lastFullBackup = Date.now(); return "ok";
        case "export_backup": return "backup.zip";
        case "backup_pick": case "backup_inspect": return { path: "x.zip", kind: "archive", created: Date.now() - 2 * 864e5, subjects: d.subjects.length, lectures: d.lectures.length, files: 23, notes: 41 };
        case "backup_restore": return null;
        case "pick_files": case "import_paths": return [];
        default: return null;
      }
    })();
    this.save();
    return r;
  },
  schedule(d) {
    const now = new Date();
    const ex = d.exams.map((e) => ({ ...e, t: parseAt(e.at) })).filter((e) => e.t > now).sort((a, b) => a.t - b.t);
    if (!ex.length) return [];
    const days = [], last = ex[ex.length - 1].t, done = new Set(d.doneSessions);
    for (let day = new Date(now.getFullYear(), now.getMonth(), now.getDate()); day <= last; day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)) {
      const date = ymd(day), wd = day.getDay(), rest = d.settings.restDays.includes(wd), sessions = [];
      ex.filter((e) => ymd(e.t) === date).forEach((e) => sessions.push({ key: `${date}|${e.id}|exam`, examId: e.id, subjectId: e.subjectId, minutes: 0, lectureIds: [], kind: "exam", done: false }));
      const act = ex.filter((e) => ymd(e.t) > date);
      if (!rest && act.length) {
        const w = act.map((e) => { const dl = Math.max(1, Math.round((new Date(e.t.getFullYear(), e.t.getMonth(), e.t.getDate()) - day) / 864e5)); return e.difficulty / Math.pow(dl, 1.2) * (dl <= 1 ? 3 : 1); });
        const sum = w.reduce((a, b) => a + b, 0);
        act.forEach((e, i) => {
          const m = Math.round(d.settings.dailyMinutes * w[i] / sum / 15) * 15;
          if (m < 30) return;
          const key = `${date}|${e.id}`;
          const fin = ymd(new Date(e.t.getFullYear(), e.t.getMonth(), e.t.getDate() - 1)) === date;
          const lec = d.lectures.filter((l) => l.subjectId === e.subjectId).slice(0, Math.max(1, Math.floor(m / 45))).map((l) => l.id);
          sessions.push({ key, examId: e.id, subjectId: e.subjectId, minutes: m, lectureIds: fin ? [] : lec, kind: fin ? "final" : "study", done: done.has(key) });
        });
      }
      days.push({ date, weekday: wd, rest, total: sessions.reduce((a, s) => a + s.minutes, 0), sessions });
    }
    return days;
  },
};
