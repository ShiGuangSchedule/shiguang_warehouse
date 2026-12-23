// 湖南科技大学 研究生课表适配脚本
// 研究生管理系统 GMIS 5.0  (http://graduate.hnust.cn/pyxx/login.aspx)
//
// 说明：
//   本科教务（kdjw.hnust.edu.cn 的 /jsxsd/，强智系）已由 HKUST_01 —— 见 HNUST_01.js —— 覆盖；
//   研究生走的是另一套系统（GMIS 5.0，ASP.NET），页面结构完全不同，故单独一个适配器。
//
//   由于 GMIS 5.0 前端结构在不同年份/不同学院角色下会有差异，本脚本采用三种策略依次尝试：
//     策略 A：从已发生的课表查询请求（XHR/JSON）里直接取数据        —— 最准
//     策略 B：解析页面上「行=节次、列=星期」的网格课表             —— 最常见
//     策略 C：解析「课程名/教师/地点/周次/节次」列表式表格          —— 兜底
//   三种都失败时，会把页面结构诊断信息打出来，方便反馈问题。

var HNUST_YJS_TIME_SLOTS = [
    { number: 1,  startTime: "08:00", endTime: "08:45" },
    { number: 2,  startTime: "08:55", endTime: "09:40" },
    { number: 3,  startTime: "10:00", endTime: "10:45" },
    { number: 4,  startTime: "10:55", endTime: "11:40" },
    { number: 5,  startTime: "14:00", endTime: "14:45" },
    { number: 6,  startTime: "14:55", endTime: "15:40" },
    { number: 7,  startTime: "16:00", endTime: "16:45" },
    { number: 8,  startTime: "16:55", endTime: "17:40" },
    { number: 9,  startTime: "19:00", endTime: "19:45" },
    { number: 10, startTime: "19:55", endTime: "20:40" }
];

// 夏季作息（五一之后，下午整体后移 30 分钟）
var HNUST_YJS_TIME_SLOTS_SUMMER = [
    { number: 1,  startTime: "08:00", endTime: "08:45" },
    { number: 2,  startTime: "08:55", endTime: "09:40" },
    { number: 3,  startTime: "10:00", endTime: "10:45" },
    { number: 4,  startTime: "10:55", endTime: "11:40" },
    { number: 5,  startTime: "14:30", endTime: "15:15" },
    { number: 6,  startTime: "15:25", endTime: "16:10" },
    { number: 7,  startTime: "16:30", endTime: "17:15" },
    { number: 8,  startTime: "17:25", endTime: "18:10" },
    { number: 9,  startTime: "19:30", endTime: "20:15" },
    { number: 10, startTime: "20:25", endTime: "21:10" }
];

var WEEKDAY_RE = /(星期|周)([一二三四五六日天])/;
var WEEKDAY_MAP = { "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "日": 7, "天": 7 };

function log() {
    console.log.apply(console, ["[HNUST-YJS]"].concat([].slice.call(arguments)));
}

function cleanText(el) {
    if (!el) return "";
    return (el.innerText || el.textContent || "").replace(/\u00a0/g, " ").trim();
}

// 取元素文本并保留换行（部分 WebView / 测试环境没有 innerText）
function cellText(el) {
    if (!el) return "";
    if (typeof el.innerText === "string" && el.innerText) return el.innerText;
    var html = (el.innerHTML || "")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/(div|p|tr|td|th|li)>/gi, "\n");
    var tmp = document.createElement("div");
    tmp.innerHTML = html;
    return (tmp.textContent || "").replace(/\u00a0/g, " ");
}

/* ------------------------------------------------------------------ *
 * 文本解析
 * ------------------------------------------------------------------ */

// "1-16周" / "1-16周(单)" / "3,4,5,6周" / "第3-14周" / "1-8,10-16周" → [1..16]
function parseWeeks(text) {
    if (!text) return [];
    var weekSet = {};

    // 单双周标记
    var oddOnly = /单周|\(单\)|（单）/.test(text);
    var evenOnly = /双周|\(双\)|（双）/.test(text);

    var re = /(\d+(?:\s*[-~—]\s*\d+)?(?:\s*[,，、]\s*\d+(?:\s*[-~—]\s*\d+)?)*)\s*周/g;
    var m;
    while ((m = re.exec(text)) !== null) {
        var segs = m[1].split(/[,，、]/);
        for (var i = 0; i < segs.length; i++) {
            var seg = segs[i].trim();
            var r = seg.match(/^(\d+)\s*[-~—]\s*(\d+)$/);
            if (r) {
                var a = parseInt(r[1], 10), b = parseInt(r[2], 10);
                if (b < a) { var t = a; a = b; b = t; }
                for (var w = a; w <= b; w++) weekSet[w] = true;
            } else if (/^\d+$/.test(seg)) {
                weekSet[parseInt(seg, 10)] = true;
            }
        }
    }

    var weeks = Object.keys(weekSet).map(Number).sort(function (a, b) { return a - b; });
    if (oddOnly && !evenOnly) weeks = weeks.filter(function (w) { return w % 2 === 1; });
    if (evenOnly && !oddOnly) weeks = weeks.filter(function (w) { return w % 2 === 0; });
    return weeks;
}

// "第1-2节" / "1-2节" / "1,2节" / "一二节" / "1-2" → {start, end}
function parseSections(text) {
    if (!text) return null;

    var m = text.match(/(\d+)\s*[-~—]\s*(\d+)\s*节/);
    if (m) {
        var a = parseInt(m[1], 10), b = parseInt(m[2], 10);
        return { start: Math.min(a, b), end: Math.max(a, b) };
    }

    var list = text.match(/第?\s*(\d+(?:\s*[,，、]\s*\d+)+)\s*节/);
    if (list) {
        var nums = list[1].split(/[,，、]/).map(function (s) { return parseInt(s.trim(), 10); })
            .filter(function (n) { return !isNaN(n); });
        if (nums.length) {
            return { start: Math.min.apply(null, nums), end: Math.max.apply(null, nums) };
        }
    }

    var single = text.match(/第?\s*(\d+)\s*节/);
    if (single) {
        var n = parseInt(single[1], 10);
        return { start: n, end: n };
    }

    return null;
}

// 从一段课程文本里抠出 { name, teacher, position }
function parseCourseBlock(lines, day, sections) {
    var name = "", teacher = "", position = "";
    var weekText = "";

    for (var i = 0; i < lines.length; i++) {
        var line = lines[i].replace(/^\s+|\s+$/g, "");
        if (!line) continue;

        if (/周(次)?[:：]/.test(line) || /周/.test(line) && /\d/.test(line)) {
            weekText += " " + line;
            continue;
        }
        var pm = line.match(/^(地点|教室|上课地点|场地)[:：]\s*(.+)$/);
        if (pm) { position = pm[2].trim(); continue; }
        var tm = line.match(/^(教师|老师|任课教师|授课教师)[:：]\s*(.+)$/);
        if (tm) { teacher = tm[2].trim(); continue; }
        var nm = line.match(/^(课程|课程名称)[:：]\s*(.+)$/);
        if (nm) { name = nm[2].trim(); continue; }

        if (parseSections(line) && !weekText) { weekText += " " + line; continue; }

        if (!name) { name = line; continue; }
        if (!teacher && line.length <= 12 && !/\d{3}/.test(line)) { teacher = line; continue; }
        if (!position) { position = line; continue; }
    }

    var weeks = parseWeeks(weekText);
    if (!name || !weeks.length) return null;

    var sec = parseSections(weekText) || sections;
    if (!sec) return null;

    return {
        name: name,
        teacher: teacher || "未知",
        position: position || "待定",
        day: day,
        startSection: sec.start,
        endSection: sec.end,
        weeks: weeks
    };
}

/* ------------------------------------------------------------------ *
 * 策略 A：从已发生的课表请求里取 JSON
 * ------------------------------------------------------------------ */

function findScheduleUrls() {
    var urls = [];
    try {
        performance.getEntriesByType("resource").forEach(function (r) {
            var u = r.name || "";
            if (!/hnust\.cn/i.test(u)) return;
            if (!/(kbcx|kbxx|xskb|kcb|timetable|schedule|course|kbxx|kblb|cxkb)/i.test(u)) return;
            if (urls.indexOf(u) === -1) urls.push(u);
        });
    } catch (e) {}
    return urls;
}

function isScheduleJson(obj) {
    if (!obj) return false;
    var arr = Array.isArray(obj) ? obj
        : (obj.rows || obj.data || obj.list || obj.items || obj.result || null);
    if (!Array.isArray(arr) || !arr.length) return false;
    var row = arr[0];
    if (typeof row !== "object") return false;
    var keys = Object.keys(row).join(",").toLowerCase();
    return /day|week|jieci|section|course|kcmc|kcm|skdd|teacher|jsxm|weekday/.test(keys);
}

async function tryStrategyRequests() {
    var urls = findScheduleUrls();
    if (!urls.length) {
        log("策略A: 页面上没有捕捉到课表请求");
        return [];
    }

    for (var i = urls.length - 1; i >= 0; i--) {
        try {
            log("策略A: 尝试 " + urls[i]);
            var resp = await fetch(urls[i], {
                credentials: "include",
                headers: { "Accept": "application/json, text/javascript, */*; q=0.01", "X-Requested-With": "XMLHttpRequest" }
            });
            if (!resp.ok) continue;
            var data = await resp.json();
            if (isScheduleJson(data)) {
                var courses = parseJsonSchedule(data);
                if (courses.length) {
                    log("策略A: 成功，解析出 " + courses.length + " 条");
                    return courses;
                }
            }
        } catch (e) {
            log("策略A: " + urls[i] + " 失败", e && e.message);
        }
    }
    return [];
}

// 尝试从 JSON 的常见字段名里取课程（GMIS 各版本字段名不一，做宽松匹配）
function parseJsonSchedule(data) {
    var arr = Array.isArray(data) ? data
        : (data.rows || data.data || data.list || data.items || data.result || []);
    if (!Array.isArray(arr)) return [];

    var out = [];
    arr.forEach(function (row) {
        if (!row || typeof row !== "object") return;

        var name = pick(row, ["kcmc", "kcm", "courseName", "coursename", "name", "title"]);
        if (!name) return;

        var day = parseInt(pick(row, ["day", "weekday", "xqjm", "xingqi", "weekDay", "dayOfWeek"]), 10);
        var secText = pick(row, ["jieci", "jcinfo", "section", "sections", "jcdm", "jc"]);
        var weekText = pick(row, ["weeks", "zcinfo", "week", "zhouci", "zcmc", "qsjsz"]);

        var sec = parseSections(String(secText || "")) || null;
        if (!sec) {
            var s = parseInt(pick(row, ["startSection", "ksjc", "start"]), 10);
            var e = parseInt(pick(row, ["endSection", "jsjc", "end"]), 10);
            if (!isNaN(s) && !isNaN(e)) sec = { start: s, end: e };
        }
        if (!sec) return;

        var weeks = parseWeeks(String(weekText || ""));
        if (!weeks.length) {
            var ws = parseInt(pick(row, ["startWeek", "qszc"]), 10);
            var we = parseInt(pick(row, ["endWeek", "jzzc"]), 10);
            if (!isNaN(ws) && !isNaN(we)) {
                for (var w = ws; w <= we; w++) weeks.push(w);
            }
        }
        if (!weeks.length) return;

        if (!(day >= 1 && day <= 7)) day = 1;

        out.push({
            name: String(name).trim(),
            teacher: String(pick(row, ["teacher", "jsxm", "teacherName", "skjs"]) || "未知").trim(),
            position: String(pick(row, ["position", "skdd", "place", "room", "cdmc", "skd"]) || "待定").trim(),
            day: day,
            startSection: sec.start,
            endSection: sec.end,
            weeks: weeks
        });
    });
    return out;
}

function pick(obj, keys) {
    for (var i = 0; i < keys.length; i++) {
        if (obj[keys[i]] !== undefined && obj[keys[i]] !== null && obj[keys[i]] !== "") {
            return obj[keys[i]];
        }
    }
    return null;
}

/* ------------------------------------------------------------------ *
 * 策略 B / C：从 DOM 表格里解析（含 iframe）
 * ------------------------------------------------------------------ */

function collectDocuments() {
    var docs = [document];
    var walk = function (win) {
        var frames;
        try { frames = win.frames; } catch (e) { return; }
        for (var i = 0; i < frames.length; i++) {
            try {
                var d = frames[i].document;
                if (d && docs.indexOf(d) === -1) {
                    docs.push(d);
                    walk(frames[i]);
                }
            } catch (e) { /* 跨域，忽略 */ }
        }
    };
    walk(window);
    return docs;
}

// 给每个 table 打分，取最像课表的那个
function scoreTable(table) {
    var score = 0;
    var text = cellText(table);
    if (/星期|周一/.test(text)) score += 20;
    if (/节次|节/.test(text)) score += 10;
    if (/周(次)?/.test(text)) score += 10;
    if (/上课地点|教室|地点/.test(text)) score += 10;
    score += Math.min(table.rows.length, 15);
    return score;
}

function findBestTable() {
    var docs = collectDocuments();
    var best = null, bestScore = 0;
    docs.forEach(function (d) {
        var tables = d.querySelectorAll("table");
        for (var i = 0; i < tables.length; i++) {
            var s = scoreTable(tables[i]);
            if (s > bestScore) { bestScore = s; best = tables[i]; }
        }
    });
    return bestScore >= 30 ? best : null;
}

// 定位表头行里的星期列位置
// 优先用单元格的 w="Monday" 属性（GMIS 等系统会给星期列打标记），其次解析「星期一」文本
var WEEKDAY_ATTR_MAP = {
    monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sunday: 7
};

function dayFromAttr(el) {
    if (!el || !el.getAttribute) return 0;
    var w = el.getAttribute("w") || el.getAttribute("data-day") || "";
    if (!w) return 0;
    return WEEKDAY_ATTR_MAP[w.replace(/\s+/g, "").toLowerCase()] || 0;
}

function detectWeekdayColumns(table) {
    var map = {};   // cellIndex -> day
    for (var r = 0; r < Math.min(table.rows.length, 3); r++) {
        var row = table.rows[r];
        var found = 0;
        for (var c = 0; c < row.cells.length; c++) {
            var cell = row.cells[c];
            var day = dayFromAttr(cell);
            if (!day) {
                var txt = cleanText(cell);
                var m = txt.match(WEEKDAY_RE);
                if (m) day = WEEKDAY_MAP[m[2]];
            }
            if (day) { map[c] = day; found++; }
        }
        if (found >= 3) return { rowIndex: r, columns: map };
    }
    return null;
}

// 行首标签 → 起始节次：支持「第1-2节」「1,2节」「上午1」「下午5」「晚上9」
function sectionFromLabel(text) {
    var t = (text || "").replace(/\s+/g, "");
    if (!t) return 0;
    var m = t.match(/^(?:上午|下午|晚上|中午|早上|早|晚)(\d{1,2})$/);
    if (m) return parseInt(m[1], 10);
    var m2 = t.match(/^(\d{1,2})$/);
    if (m2) return parseInt(m2[1], 10);
    var sec = parseSections(t);
    return sec ? sec.start : 0;
}

// 把课程单元格拆成 { name, teacher, position, weeksText }
// GMIS 的格子形如：<p><br>翻译与写作 翻译与写作8班<span>2-5周</span> 舒艳<span>九教205 </span></p>
// 即「课程名 教学班 [周次] 教师 [地点]」，周次和地点被 <span> 包住，靠 span 边界切分最稳。
function parseGmisCell(cell) {
    var box = null;
    if (cell.querySelector) {
        box = cell.querySelector("div[class*='subject']") || cell.querySelector("p") || cell;
    } else {
        box = cell;
    }

    var inner = box.innerHTML || "";
    var spanTexts = [];

    // 先把 <span> 换成哨兵标记，剩下的文本就是骨架
    var marked = inner
        .replace(/<br\s*\/?>/gi, " ")
        .replace(/<span[^>]*>/gi, "\uE000")
        .replace(/<\/span>/gi, "\uE001");

    marked = marked.replace(/\uE000([\s\S]*?)\uE001/g, function (_, t) {
        spanTexts.push(t.replace(/\s+/g, " ").trim());
        return "|";
    });

    var skeleton = marked
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/\|+/g, "|")
        .replace(/\s+/g, " ")
        .trim();

    var weeksText = "";
    for (var i = 0; i < spanTexts.length; i++) {
        if (/\d\s*[-–~,，、]?\s*\d?\s*周/.test(spanTexts[i])) { weeksText = spanTexts[i]; break; }
    }

    var parts = skeleton.split("|").map(function (s) { return s.trim(); }).filter(function (s) { return s; });
    var head = parts[0] || "";
    if (!head) return null;

    // 课程名 + 教学班：「翻译与写作 翻译与写作8班」→ 课程名取第一个词，教学班丢弃
    var tokens = head.split(/\s+/).filter(Boolean);
    var name = tokens[0] || "";
    var teacher = "", position = "";

    // 第一对 span 与第二对 span 之间的那一段就是教师
    if (parts.length > 1) teacher = parts[1];

    // 剩余 span 里挑一个当下的地点（去掉周次那个）
    for (var j = 0; j < spanTexts.length; j++) {
        var s = spanTexts[j];
        if (!s || s === weeksText) continue;
        if (/周/.test(s) && !/[\u4e00-\u9fa5]{2,}(楼|教|室|馆|场|区|厅|院)/.test(s)) continue;
        position = s;
        break;
    }

    // 教师被 span 包住的情况（骨架里那一段是空的）
    if (!teacher) {
        for (var t = 0; t < spanTexts.length; t++) {
            var cand = spanTexts[t];
            if (!cand || cand === weeksText || cand === position) continue;
            if (/^[\u4e00-\u9fa5·]{2,4}$/.test(cand)) { teacher = cand; break; }
        }
    }

    // 兜底：骨架里带「地点：」「教室：」前缀的
    for (var k = 1; k < parts.length; k++) {
        var pm = parts[k].match(/^(地点|教室|上课地点|场地)[:：]\s*(.+)$/);
        if (pm) position = pm[2].trim();
        var nm = parts[k].match(/^(教师|老师|任课教师|授课教师)[:：]\s*(.+)$/);
        if (nm) teacher = nm[2].trim();
    }

    if (!name) return null;
    return {
        name: name,
        teacher: teacher,
        position: position,
        weeksText: weeksText || skeleton
    };
}

// 路径 1：星期写在单元格属性上（GMIS：<td w="Tuesday">），跨节次用 rowspan 表达
function gridByDayAttr(table, wd) {
    var courses = [];
    var occupied = {};   // "行#星期" -> true，被上方 rowspan 占住

    for (var r = wd.rowIndex + 1; r < table.rows.length; r++) {
        var row = table.rows[r];
        var rowSection = 0;

        for (var c = 0; c < row.cells.length; c++) {
            var cell = row.cells[c];

            // 行首「上午1 / 下午5 / 晚上9」给出起始节次
            if (!rowSection) rowSection = sectionFromLabel(cleanText(cell));

            var day = dayFromAttr(cell) || wd.columns[c];
            if (!day || !rowSection) continue;

            var key = r + "#" + day;
            if (occupied[key]) continue;   // rowspan 已覆盖，这里只是补齐用的重复格

            var span = Math.max(1, cell.rowSpan || 1);
            for (var d = 0; d < span; d++) occupied[(r + d) + "#" + day] = true;

            var parsed = parseGmisCell(cell);
            if (!parsed) continue;
            var weeks = parseWeeks(parsed.weeksText);
            if (!weeks.length) continue;

            courses.push({
                name: parsed.name,
                teacher: parsed.teacher || "未知",
                position: parsed.position || "待定",
                day: day,
                startSection: rowSection,
                endSection: rowSection + span - 1,
                weeks: weeks
            });
        }
    }
    return courses;
}

// 路径 2：通用网格（星期在表头文本里，节次在行首文本里，需自行维护 rowspan 占用）
function gridByCursor(table, wd) {
    var courses = [];
    var occupied = {};   // "行:列" -> true

    for (var r = wd.rowIndex + 1; r < table.rows.length; r++) {
        var row = table.rows[r];
        var col = 0;
        var rowSections = null;

        for (var c = 0; c < row.cells.length; c++) {
            var cell = row.cells[c];
            while (occupied[r + ":" + col]) col++;

            var rs = Math.max(1, cell.rowSpan || 1);
            var cs = Math.max(1, cell.colSpan || 1);
            for (var dr = 0; dr < rs; dr++) {
                for (var dc = 0; dc < cs; dc++) occupied[(r + dr) + ":" + (col + dc)] = true;
            }

            if (col === 0) {
                var lab = cleanText(cell);
                var s = parseSections(lab);
                rowSections = s || (sectionFromLabel(lab) ? { start: sectionFromLabel(lab), end: sectionFromLabel(lab) } : null);
            }

            var day = wd.columns[col];
            if (day && rowSections) {
                var raw = cellText(cell);
                if (raw.trim()) {
                    var blocks = raw.split(/\n\s*\n|\n[-—=]{3,}\n/).filter(function (b) { return b.trim(); });
                    if (!blocks.length) blocks = [raw];
                    for (var b = 0; b < blocks.length; b++) {
                        var lines = blocks[b].split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
                        var course = parseCourseBlock(lines, day, rowSections);
                        if (course) courses.push(course);
                    }
                }
            }

            col += cs;
        }
    }
    return courses;
}

function tryStrategyGrid(table) {
    var wd = detectWeekdayColumns(table);
    if (!wd) {
        log("策略B: 没找到「星期」表头行");
        return [];
    }

    var attrCells = table.querySelectorAll("td[w], td[data-day]");
    var courses = attrCells && attrCells.length > 5 ? gridByDayAttr(table, wd) : gridByCursor(table, wd);

    log("策略B: 网格解析出 " + courses.length + " 条" + (attrCells && attrCells.length > 5 ? "（属性定位）" : "（游标定位）"));
    return courses;
}

function tryStrategyList(table) {
    // 表头：课程名称 | 教师 | 地点 | 周次 | 节次 | 星期
    var headerRow = null, headerIdx = -1;
    for (var r = 0; r < Math.min(table.rows.length, 4); r++) {
        var txt = cleanText(table.rows[r]);
        if (/课程/.test(txt) && /(教师|老师)/.test(txt)) { headerRow = table.rows[r]; headerIdx = r; break; }
    }
    if (!headerRow) {
        log("策略C: 没找到列表式表头");
        return [];
    }

    var col = {};
    for (var c = 0; c < headerRow.cells.length; c++) {
        var h = cleanText(headerRow.cells[c]);
        if (/课程/.test(h)) col.name = c;
        else if (/(教师|老师)/.test(h)) col.teacher = c;
        else if (/(地点|教室|场地)/.test(h)) col.position = c;
        else if (/周/.test(h) && !/星期/.test(h)) col.weeks = c;
        else if (/节/.test(h)) col.sections = c;
        else if (/星期|周[一二三四五六日天]/.test(h)) col.day = c;
    }
    if (col.name === undefined) return [];

    var courses = [];
    for (var i = headerIdx + 1; i < table.rows.length; i++) {
        var row = table.rows[i];
        var name = col.name !== undefined ? cleanText(row.cells[col.name]) : "";
        if (!name) continue;

        var weekText = col.weeks !== undefined ? cleanText(row.cells[col.weeks]) : "";
        var weeks = parseWeeks(weekText);
        if (!weeks.length) continue;

        var secText = col.sections !== undefined ? cleanText(row.cells[col.sections]) : "";
        var sec = parseSections(secText) || { start: 1, end: 2 };

        var day = 1;
        if (col.day !== undefined) {
            var m = cleanText(row.cells[col.day]).match(WEEKDAY_RE);
            day = m ? WEEKDAY_MAP[m[2]] : parseInt(cleanText(row.cells[col.day]), 10) || 1;
        }

        courses.push({
            name: name,
            teacher: col.teacher !== undefined ? cleanText(row.cells[col.teacher]) || "未知" : "未知",
            position: col.position !== undefined ? cleanText(row.cells[col.position]) || "待定" : "待定",
            day: day,
            startSection: sec.start,
            endSection: sec.end,
            weeks: weeks
        });
    }
    return courses;
}

/* ------------------------------------------------------------------ *
 * 去重 / 合并
 * ------------------------------------------------------------------ */

function dedup(courses) {
    var index = {}, result = [];
    courses.forEach(function (c) {
        var key = [c.day, c.startSection, c.endSection, c.name, c.teacher, c.position].join("|");
        if (index[key] === undefined) {
            index[key] = result.length;
            result.push(c);
        } else {
            var ex = result[index[key]];
            c.weeks.forEach(function (w) {
                if (ex.weeks.indexOf(w) === -1) ex.weeks.push(w);
            });
        }
    });
    result.forEach(function (c) {
        c.weeks.sort(function (a, b) { return a - b; });
    });
    return result;
}

/* ------------------------------------------------------------------ *
 * 诊断信息
 * ------------------------------------------------------------------ */

function buildDiagnostics() {
    var docs = collectDocuments();
    var lines = ["页面: " + location.href, "iframe 数: " + (docs.length - 1)];
    docs.forEach(function (d, i) {
        var tables = d.querySelectorAll("table");
        lines.push("文档[" + i + "] table 数: " + tables.length);
        for (var t = 0; t < Math.min(tables.length, 5); t++) {
            var tb = tables[t];
            var head = tb.rows.length ? cleanText(tb.rows[0]).replace(/\s+/g, " ").slice(0, 60) : "";
            lines.push("  table" + t + " id=" + (tb.id || "-") + " rows=" + tb.rows.length + " 首行: " + head);
        }
    });
    return lines.join("\n");
}

/* ------------------------------------------------------------------ *
 * 主流程
 * ------------------------------------------------------------------ */

async function runImport() {
    if (!window.shiguangBridgePromise || !window.shiguangBridge) {
        alert("本脚本需要在拾光课程表 App 内运行（未检测到 Bridge）。\n" +
              "如仅想在浏览器里调试，请看 Console 输出。");
    }

    var useSummer = false;
    if (window.shiguangBridgePromise && window.shiguangBridgePromise.showSingleSelection) {
        try {
            var idx = await window.shiguangBridgePromise.showSingleSelection(
                "请选择作息时间（研究生 45 分钟一节）",
                JSON.stringify(["非夏季作息（下午 14:00 开始）", "夏季作息（下午 14:30 开始）"]),
                0
            );
            useSummer = (idx === 1 || idx === "1");
        } catch (e) {}
    }

    if (window.shiguangBridge) window.shiguangBridge.showToast("正在解析研究生课表...");

    var courses = await tryStrategyRequests();

    if (!courses.length) {
        var table = findBestTable();
        if (table) {
            courses = tryStrategyGrid(table);
            if (!courses.length) courses = tryStrategyList(table);
        } else {
            log("策略B/C: 页面上没有像课表的表格");
        }
    }

    courses = dedup(courses);

    if (!courses.length) {
        var diag = buildDiagnostics();
        log(diag);
        if (window.shiguangBridgePromise && window.shiguangBridgePromise.showAlert) {
            await window.shiguangBridgePromise.showAlert(
                "未解析到课程",
                "请确认：\n1. 已登录研究生管理系统\n2. 已进入「我的课表」并加载完成\n" +
                "3. 课表学期选的是当前学期\n\n页面结构摘要：\n" + diag,
                "知道了"
            );
        } else {
            alert("未解析到课程\n\n" + diag);
        }
        return;
    }

    var slots = useSummer ? HNUST_YJS_TIME_SLOTS_SUMMER : HNUST_YJS_TIME_SLOTS;

    if (window.shiguangBridgePromise) {
        await window.shiguangBridgePromise.savePresetTimeSlots(JSON.stringify(slots));
        await window.shiguangBridgePromise.saveCourseConfig(JSON.stringify({
            semesterStartDate: null,
            semesterTotalWeeks: 20,
            defaultClassDuration: 45,
            defaultBreakDuration: 10,
            firstDayOfWeek: 1
        }));
        await window.shiguangBridgePromise.saveImportedCourses(JSON.stringify(courses));
        if (window.shiguangBridge) {
            window.shiguangBridge.showToast("研究生课表导入成功，共 " + courses.length + " 门课程");
            window.shiguangBridge.notifyTaskCompletion();
        }
    } else {
        console.log(JSON.stringify({ version: 1, courses: courses, timeSlots: slots }, null, 2));
        alert("调试模式：解析到 " + courses.length + " 门课程，JSON 已打印到 Console。");
    }
}

(async function () {
    try {
        await runImport();
    } catch (error) {
        console.error("[HNUST-YJS] 导入失败:", error);
        var msg = "错误: " + (error && error.message ? error.message : error) +
                  "\n\n请确认：\n1. 已登录研究生管理系统\n2. 已打开「我的课表」并加载完成";
        if (window.shiguangBridgePromise && window.shiguangBridgePromise.showAlert) {
            await window.shiguangBridgePromise.showAlert("导入失败", msg, "确定");
        } else {
            alert(msg);
        }
    }
})();
