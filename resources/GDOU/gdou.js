/**
 * 广东海洋大学教务课表导入适配
 * @date 2026-12-27
 * @author Mccurtain, Yihe-ng
 * @version 3.0
 *
 * 特别鸣谢：
 * @mei-iem
 * @Yihe-ng(阳江校区适配)
 * 以上用户对适配提供的支持
 *
 * 入口经学校零信任反代（https://wfw.gdou.edu.cn/https://jw.gdou.edu.cn/），
 * 支持动态读取基础作息（含第 4 节修正与兜底）、学分导入、按课程自动识别校区、可选导入考试安排。
 */

(function () {

// ==================== 常量 ====================

// 阳江基础作息兜底（慎思楼）
const YangjiangTimeSlots = [
    { number: 1, startTime: "08:10", endTime: "08:55" },
    { number: 2, startTime: "09:05", endTime: "09:50" },
    { number: 3, startTime: "10:20", endTime: "11:05" },
    { number: 4, startTime: "11:15", endTime: "12:00" },
    { number: 5, startTime: "14:30", endTime: "15:15" },
    { number: 6, startTime: "15:20", endTime: "16:05" },
    { number: 7, startTime: "16:20", endTime: "17:05" },
    { number: 8, startTime: "17:10", endTime: "17:55" },
    { number: 9, startTime: "19:30", endTime: "20:15" },
    { number: 10, startTime: "20:25", endTime: "21:10" }
];

const TimeSlots = [
    { number: 1, startTime: "08:10", endTime: "08:55" },
    { number: 2, startTime: "09:00", endTime: "09:45" },
    { number: 3, startTime: "10:15", endTime: "11:00" },
    { number: 4, startTime: "11:05", endTime: "11:50" },
    { number: 5, startTime: "14:30", endTime: "15:15" },
    { number: 6, startTime: "15:20", endTime: "16:05" },
    { number: 7, startTime: "16:30", endTime: "17:15" },
    { number: 8, startTime: "17:20", endTime: "18:05" },
    { number: 9, startTime: "19:30", endTime: "20:15" },
    { number: 10, startTime: "20:25", endTime: "21:10" }
];

// 湖光、海滨特殊作息（指定楼/室外场地）匹配规则：
// 前提：节次处于特殊时间段（3-4、7-8 节，见 SPECIAL_TIME_BLOCKS）；
// 上课地点命中以下任意一种情况即打标特殊时间：
//   1. 楼名包含匹配（venues，如 "实验楼" 命中 "实验楼301"、"网球场（实验楼东面）"），
//      另支持简写正则（venuePatterns，如海滨 "实"+房间号 = 实验楼简写，实506-1计算机（2）室）；
//   2. 含方位词（东面/南面/西面/北面，如 "XX（实验楼东面）"）；
//   3. 含运动场（"场"字，覆盖 网球场/匹克场/足球场/篮球场/田径场 等各类场地）。
// 均未命中的其他教室（教学楼等）使用对应校区的基础作息。
const CAMPUS_CONFIGS = [
    {
        id: "huguang",
        label: "湖光校区",
        fallbackSlots: TimeSlots,
        venues: ["广学楼", "明德楼"],
        venuePatterns: [],
        outdoorKeywords: []
    },
    {
        id: "haibin",
        label: "海滨校区",
        fallbackSlots: TimeSlots,
        venues: ["实验楼"],
        venuePatterns: [{ name: "实验楼简写", pattern: /^实\d/ }],
        // 室外场地关键词："场"通用覆盖 网球场/篮球场/排球场/匹克场/田径场 等各类场地（含简写）；
        // 方向词覆盖 "XX（实验楼东面）" 这类括号方位写法
        outdoorKeywords: ["场", "东面", "南面", "西面", "北面"]
    },
    {
        id: "yangjiang",
        label: "阳江校区",
        campusId: "BBF8A51ACEA2144EE053768926D2788B",
        useBuilding: true,
        fallbackSlots: YangjiangTimeSlots,
        requireCampusId: true,
        venues: [],
        venuePatterns: [{ name: "非慎思楼场地", pattern: /^(?!.*慎思楼).+/ }],
        outdoorKeywords: [],
        specialTimeBlocks: [
            { startSection: 3, endSection: 4, startTime: "10:10", endTime: "11:40" }
        ]
    }
];

// 指定楼/室外场地的特殊作息时间块（连堂）
const SPECIAL_TIME_BLOCKS = [
    { startSection: 3, endSection: 4, startTime: "10:05", endTime: "11:35" },
    { startSection: 7, endSection: 8, startTime: "16:25", endTime: "17:50" }
];

// ==================== 解析函数 ====================

/**
 * 将周次字符串展开为具体周次数组
 * 支持范围（如 1-16周）、单周（如 6周）、单双周（如 1-8周(单)）、
 * 以及逗号分隔的多种写法混合，全角逗号也会被兼容
 */
function parseWeeks(weekStr) {
    if (!weekStr) return [];

    const groups = String(weekStr).replace(/（/g, '(').replace(/）/g, ')')
        .replace(/周数\s*[:：]/g, '').replace(/[~～至—–]\s*第?/g, '-').split(/[,，、;；]/);
    const weeks = [];

    for (const group of groups) {
        const item = group.trim().replace(/第\s*/g, '').replace(/\(\s*([单双])周?\s*\)/g, '($1)');
        if (!item) continue;

        const match = item.match(/^(\d+)(?:\s*-\s*(\d+))?\s*周?\s*(?:\(([单双])\))?$/);
        if (!match) return [];
        const start = Number(match[1]);
        const end = Number(match[2] || match[1]);
        if (start < 1 || end < start || !Number.isSafeInteger(end)) return [];
        for (let w = start; w <= end; w++) {
            if (match[3] === '单' && w % 2 === 0) continue;
            if (match[3] === '双' && w % 2 !== 0) continue;
            weeks.push(w);
        }
    }

    return [...new Set(weeks)].sort((a, b) => a - b);
}

/**
 * 解析节次字段，如 "1-2"、"3"、"1-2节"，得到起止节次
 * 格式无法识别或数值不合法时返回 null
 */
function parseSectionRange(sectionStr) {
    const text = sectionStr == null ? '' : String(sectionStr);
    const match = text.match(/^\s*(?:第)?(\d+)\s*(?:-\s*(\d+))?\s*节?\s*$/);

    if (!match) return null;

    const startSection = Number(match[1]);
    const endSection = Number(match[2] || match[1]);

    if (!Number.isInteger(startSection) || !Number.isInteger(endSection) ||
        startSection < 1 || endSection < startSection) {
        return null;
    }

    return { startSection, endSection };
}

// 提前公选课课程名
function normalizeCourseName(rawName) {
    const name = String(rawName).trim();
    if (!name) return name;

    const match = name.match(/^[（(]([^（）()]+)[）)]\s*/);
    if (!match) return name;

    const rest = name.slice(match[0].length);
    if (!rest) return name;

    return `${rest}(${match[1]})`;
}

/**
 * 节次与周次合并去重函数
 * @param {Array<Object>} courses 原始解析课程数组
 * @returns {Array<Object>} 合并去重后的课程数组
 */
function mergeAndDistinctCourses(courses) {
    if (!Array.isArray(courses) || courses.length <= 1) return courses;

    // 按周比较，避免两段排课的周次部分重叠时重复导入。
    const list = courses.flatMap(c => c.weeks.map(week => ({ ...c, weeks: [week] })));

    // 第一步：按课程、周次排序后合并连续节次，同时剔除完全重复项
    list.sort((a, b) =>
        a._campusConfig.id.localeCompare(b._campusConfig.id) ||
        a.name.localeCompare(b.name) ||
        a.teacher.localeCompare(b.teacher) ||
        a.position.localeCompare(b.position) ||
        (a.credit ?? 0) - (b.credit ?? 0) ||
        (a.day || 0) - (b.day || 0) ||
        a.weeks[0] - b.weeks[0] ||
        (a.startSection || 0) - (b.startSection || 0)
    );

    const step1 = [];
    let current = list[0];

    for (let i = 1; i < list.length; i++) {
        const next = list[i];

        const isSameCourse =
            current._campusConfig === next._campusConfig &&
            current.name === next.name &&
            current.teacher === next.teacher &&
            current.position === next.position &&
            current.day === next.day &&
            (current.credit == null || next.credit == null || current.credit === next.credit) &&
            current.weeks[0] === next.weeks[0];

        // 保留特殊连堂的起止边界，避免把 1–2 与错峰的 3–4 合成 1–4。
        const campus = current._campusConfig;
        const boundary = isSameCourse && current.endSection + 1 === next.startSection &&
            matchesSpecialVenue(current.position, campus) &&
            (campus.specialTimeBlocks || SPECIAL_TIME_BLOCKS).some(block =>
                next.startSection === block.startSection || current.endSection === block.endSection);
        if (isSameCourse && next.startSection <= current.endSection + 1 && !boundary) {
            current.endSection = Math.max(current.endSection, next.endSection);
            if (current.credit == null && next.credit != null) current.credit = next.credit;
        } else {
            step1.push(current);
            current = next;
        }
    }
    step1.push(current);

    // 第二步：按课程、节次排序后合并相同节次的周次
    step1.sort((a, b) =>
        a._campusConfig.id.localeCompare(b._campusConfig.id) ||
        a.name.localeCompare(b.name) ||
        a.teacher.localeCompare(b.teacher) ||
        a.position.localeCompare(b.position) ||
        (a.credit ?? 0) - (b.credit ?? 0) ||
        (a.day || 0) - (b.day || 0) ||
        (a.startSection || 0) - (b.startSection || 0) ||
        (a.endSection || 0) - (b.endSection || 0)
    );

    const step2 = [];
    let cur = step1[0];

    for (let i = 1; i < step1.length; i++) {
        const nxt = step1[i];

        const isSameSection =
            cur._campusConfig === nxt._campusConfig &&
            cur.name === nxt.name &&
            cur.teacher === nxt.teacher &&
            cur.position === nxt.position &&
            cur.day === nxt.day &&
            (cur.credit == null || nxt.credit == null || cur.credit === nxt.credit) &&
            cur.startSection === nxt.startSection &&
            cur.endSection === nxt.endSection;

        if (isSameSection) {
            // 周次取并集：1-8 周 + 9-16 周 -> 1-16 周
            cur.weeks = Array.from(new Set([...cur.weeks, ...nxt.weeks])).sort((a, b) => a - b);
            if (cur.credit == null && nxt.credit != null) cur.credit = nxt.credit;
        } else {
            step2.push(cur);
            cur = nxt;
        }
    }
    step2.push(cur);

    return step2;
}

// ==================== 特殊作息处理 ====================

/**
 * 判断位置是否命中特殊场地（指定楼或室外场地），返回命中的类型与关键词
 * 楼名与室外关键词取并集，包含任一即可；命中者打标特殊作息
 * @returns {{type: 'venue'|'outdoor', key: string}|null}
 */
function matchesSpecialVenue(positionText, campusConfig) {
    const venueHit = campusConfig.venues.find(venue => positionText.includes(venue));
    if (venueHit) return { type: 'venue', key: venueHit };
    const patternHit = (campusConfig.venuePatterns || []).find(p => p.pattern.test(positionText));
    if (patternHit) return { type: 'venue', key: patternHit.name };
    const outdoorHit = campusConfig.outdoorKeywords.find(keyword => positionText.includes(keyword));
    if (outdoorHit) return { type: 'outdoor', key: outdoorHit };
    return null;
}

/**
 * 判断课程是否命中所在校区的特殊作息
 * 命中指定楼/室外场地的课程，在节次恰为特殊时间块（3-4/7-8 节）时打标特殊时间；
 * 其他普通教室不打标，使用对应校区的基础作息。
 * 返回对象附带 reason 判定原因，供内部诊断与本地验证脚本使用（不写入导出课程）。
 */
function getCustomTime(position, startSection, endSection, campusConfig) {
    const positionText = position == null ? '' : String(position);
    const hit = matchesSpecialVenue(positionText, campusConfig);
    if (!hit) return { marked: false, reason: 'no-block' };

    const block = (campusConfig.specialTimeBlocks || SPECIAL_TIME_BLOCKS).find(
        b => b.startSection === startSection && b.endSection === endSection
    );
    if (block) return { marked: true, startTime: block.startTime, endTime: block.endTime, reason: `special-${hit.type}:${hit.key}` };
    return { marked: false, reason: `special-${hit.type}:${hit.key}-no-block` };
}

// ==================== 数据解析 ====================

/**
 * 解析课程学分：允许小数和 0；缺失或非法值返回 null，不影响课程导入
 */
function parseCredit(value) {
    if (typeof value !== "number" && typeof value !== "string") return null;
    if (typeof value === "string" && value.trim() === "") return null;
    const credit = Number(value);
    return Number.isFinite(credit) && credit >= 0 ? credit : null;
}

/**
 * 根据单条课程的 xqmc / xqh1 字段识别所属校区配置（湖光 / 海滨 / 阳江）
 */
function detectCampusConfigFromCourse(rawCourse) {
    if (!rawCourse || typeof rawCourse !== 'object') return null;
    const campusText = `${rawCourse.xqmc ?? ''} ${rawCourse.xqh1 ?? ''}`;
    const campusId = String(rawCourse.xqh_id ?? '').trim();
    return CAMPUS_CONFIGS.find(c => campusText.includes(c.label.replace(/校区$/, ''))) ||
        CAMPUS_CONFIGS.find(c => c.campusId === campusId) || null;
}

/**
 * 统计整份课表中识别到的校区（支持单校区与跨校区混合课表）
 * 未识别到校区时返回 null，交由调用方回退到手动选择校区
 */
function resolveCampusPlan(jsonData) {
    if (!jsonData || !Array.isArray(jsonData.kbList)) return null;

    const counts = new Map();
    for (const raw of jsonData.kbList) {
        if (!raw || typeof raw !== 'object') continue;
        if (!raw.kcmc || raw.xqj == null || raw.jcs == null || raw.zcd == null) continue;
        const matched = detectCampusConfigFromCourse(raw);
        if (!matched) continue;
        counts.set(matched.id, (counts.get(matched.id) || 0) + 1);
    }

    if (counts.size === 0) return null;

    const ranked = Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([id]) => CAMPUS_CONFIGS.find(item => item.id === id));

    return {
        defaultCampus: ranked[0],
        detectedCampuses: ranked,
        isMultiCampus: ranked.length > 1
    };
}

/**
 * 从 kbList 中提取出现次数最多的 xqh_id，供作息接口按校区查询
 */
function extractPrimaryCampusId(jsonData, campus) {
    if (!jsonData || !Array.isArray(jsonData.kbList)) return "";

    const counts = new Map();
    for (const raw of jsonData.kbList) {
        if (!raw || typeof raw !== 'object') continue;
        if (campus && detectCampusConfigFromCourse(raw) !== campus) continue;
        const id = raw.xqh_id == null ? '' : String(raw.xqh_id).trim();
        if (!id) continue;
        counts.set(id, (counts.get(id) || 0) + 1);
    }

    if (counts.size === 0) return "";
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0][0];
}

/**
 * 解析正方 v9 课表接口返回的 JSON，提取有效课程
 * 数据位于 kbList 字段；课程名/星期/节次/周次缺失或不合法的记录会被跳过，
 * 教师、教室允许为空。
 * 优先按课程自身 xqmc/xqh1 识别校区，缺失时回退到 fallbackCampusConfig。
 */
function parseJsonData(jsonData, fallbackCampusConfig, autoDetectPerCourse, otherSlots) {
    if (!jsonData || !Array.isArray(jsonData.kbList)) return [];

    const courses = [];

    for (const raw of jsonData.kbList) {
        if (!raw || typeof raw !== 'object') continue;
        if (!String(raw.kcmc ?? "").trim() || raw.xqj == null || raw.jcs == null || raw.zcd == null) continue;

        const courseCampusConfig = (autoDetectPerCourse && detectCampusConfigFromCourse(raw)) || fallbackCampusConfig;
        const weeks = parseWeeks(raw.zcd);
        if (weeks.length === 0) continue;

        const sectionRange = parseSectionRange(raw.jcs);
        if (!sectionRange) continue;

        const day = Number(raw.xqj); // 1=周一 ... 7=周日
        if (isNaN(day) || day < 1 || day > 7) continue;

        const building = courseCampusConfig.useBuilding ? String(raw.lh ?? '').trim() : '';
        const room = String(raw.cdmc ?? '').trim();
        const position = building && !room.includes(building) ? (building + ' ' + room).trim() : room;
        const credit = parseCredit(raw.xf);

        const course = {
            name: normalizeCourseName(raw.kcmc),
            teacher: raw.xm == null ? '' : String(raw.xm).trim(),
            position,
            day,
            startSection: sectionRange.startSection,
            endSection: sectionRange.endSection,
            weeks,
            _campusConfig: courseCampusConfig
        };
        if (credit !== null) {
            course.credit = credit;
        }

        courses.push(course);
    }

    const skipped = jsonData.kbList.length - courses.length;
    if (skipped) window.shiguangBridge.showToast(`已跳过 ${skipped} 条未排课或信息不完整的记录，请核对课表。`);
    const mergedCourses = mergeAndDistinctCourses(courses);

    // 在合并后按最终节次匹配一次特殊作息。
    return mergedCourses.map(course => {
        const campusForCourse = course._campusConfig || fallbackCampusConfig;
        const cleaned = { ...course };
        delete cleaned._campusConfig;

        // 一张课表只能保存一套基础作息。跨阳江时为另一套作息逐课写入时间。
        const customTime = getCustomTime(cleaned.position, cleaned.startSection, cleaned.endSection, campusForCourse);
        if (customTime.marked) {
            cleaned.isCustomTime = true;
            cleaned.customStartTime = customTime.startTime;
            cleaned.customEndTime = customTime.endTime;
        } else if (otherSlots && campusForCourse.fallbackSlots !== fallbackCampusConfig.fallbackSlots) {
            cleaned.isCustomTime = true;
            cleaned.customStartTime = otherSlots[cleaned.startSection - 1]?.startTime;
            cleaned.customEndTime = otherSlots[cleaned.endSection - 1]?.endTime;
        }
        return cleaned;
    });
}

// ==================== 日期工具 ====================

/**
 * 把教务返回的日期字段规范为 yyyy-MM-dd
 * 兼容 "-"、"."、"/" 以及中文"年月日"等分隔写法
 */
function normalizeStartDate(value) {
    const match = String(value || "").match(/(\d{4})[-\/.年](\d{1,2})[-\/.月](\d{1,2})/);
    if (!match) return null;
    return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
}

/**
 * 在校历响应中查找第 1 周开学日期
 * 兼容顶层数组、data/list/rows 等包装对象，以及 zrq/zcrq/rq/ksrq 字段
 */
function findSemesterStartDate(value) {
    if (value == null) return null;

    if (typeof value !== "object") return normalizeStartDate(value);

    if (Array.isArray(value)) {
        const firstWeek = value.find(item =>
            item && typeof item === "object" &&
            (String(item.zs) === "1" || String(item.zsmc) === "1")
        ) || value[0];
        const found = findSemesterStartDate(firstWeek);
        if (found) return found;

        for (const item of value) {
            const date = findSemesterStartDate(item);
            if (date) return date;
        }
        return null;
    }

    for (const field of ["zrq", "zcrq", "rq", "ksrq"]) {
        const date = normalizeStartDate(value[field]);
        if (date) return date;
    }

    for (const item of Object.values(value)) {
        const date = findSemesterStartDate(item);
        if (date) return date;
    }

    return null;
}

// ==================== 接口地址推导与登录态校验 ====================

const WFW_ORIGIN = "https://wfw.gdou.edu.cn";
const WFW_PROXY_BASE = "/https://jw.gdou.edu.cn";
const WFW_ENTRY_URL = `${WFW_ORIGIN}${WFW_PROXY_BASE}/`;
const TIMETABLE_HOSTS = new Set(["wfw.gdou.edu.cn", "jw.gdou.edu.cn"]);

// 探测成功后缓存实际可用的教务接口前缀，供后续周次/课表请求复用
let resolvedScheduleBase = null;

/**
 * 从 URL 路径提取教务接口前缀（直连 "" 或反代前缀）
 */
function extractScheduleBaseFromPath(path) {
    const text = String(path || "");
    const kbIndex = text.indexOf("/kbcx/");
    if (kbIndex >= 0) return text.slice(0, kbIndex);

    const proxyPrefix = text.match(/^\/(?:https?:\/\/[^/]+|(?:http|https|https-443)\/[^/]+)/i);
    return proxyPrefix ? proxyPrefix[0] : null;
}

/**
 * 生成候选教务接口前缀（按优先级去重）：
 *   1. 当前页已位于 /kbcx/ 或反代前缀下时，优先沿用当前前缀；
 *   2. 位于 wfw.gdou.edu.cn 非课表页（如统一网关/移动门户首页）时，
 *      优先尝试反代前缀 "/https://jw.gdou.edu.cn"，
 *      再回退到 ""（兼容 WFW 登录后去掉前缀的路由）；
 *   3. 其余同源教务直连页使用 ""。
 */
function getCandidateScheduleBases() {
    const path = (window.location && window.location.pathname) || "";
    const host = (window.location && window.location.hostname) || "";
    const candidates = [];

    if (resolvedScheduleBase !== null) {
        candidates.push(resolvedScheduleBase);
    }

    const fromPath = extractScheduleBaseFromPath(path);
    if (fromPath !== null) {
        candidates.push(fromPath);
    }

    if (host === "wfw.gdou.edu.cn") {
        candidates.push(WFW_PROXY_BASE, "");
    } else {
        candidates.push("");
    }

    return [...new Set(candidates)];
}

/**
 * 推导教务系统接口前缀，兼容直连与反代前缀
 */
function getScheduleBase() {
    if (resolvedScheduleBase !== null) return resolvedScheduleBase;
    return getCandidateScheduleBases()[0] || "";
}

/**
 * 拼接教务系统任意路径接口地址，自动带上直连/反代前缀
 * @param {string} apiPath 以 "/" 开头的接口路径，例如 "/kwgl/kscx_cxXsksxxIndex.html"
 * @param {string} query 可选查询串，例如 "gnmkdm=N358105"
 * @param {string} [baseOverride] 可选指定前缀
 */
function buildApiUrl(apiPath, query, baseOverride) {
    const base = baseOverride !== undefined ? baseOverride : getScheduleBase();
    const queryString = query ? `?${query}` : "";
    return `${window.location.origin}${base}${apiPath}${queryString}`;
}

/**
 * 拼接教务系统 /kbcx/ 接口地址，自动带上直连/反代前缀
 * @param {string} modulePath 接口文件名，例如 "xskbcx_cxXsgrkb.html"
 * @param {string} query 可选查询串，例如 "gnmkdm=N2151"
 * @param {string} [baseOverride] 可选指定前缀
 */
function buildScheduleUrl(modulePath, query, baseOverride) {
    return buildApiUrl(`/kbcx/${modulePath}`, query, baseOverride);
}

/**
 * 从 select 元素解析学年和学期选项。
 * 默认索引优先使用当前 select.value，确保跟随页面默认值。
 */
function parseSelectOptions(selectElement) {
    if (!selectElement || typeof selectElement.querySelectorAll !== "function") {
        return { options: [], defaultIndex: 0 };
    }

    const options = [];
    let defaultIndex = 0;
    Array.from(selectElement.querySelectorAll("option")).forEach(option => {
        const value = String(option.value || "").trim();
        if (!value) return;

        const text = String(option.textContent || "").trim() || value;
        if (option.selected) defaultIndex = options.length;
        options.push({ value, text });
    });

    const currentValue = String(selectElement.value || "").trim();
    const currentIndex = options.findIndex(option => option.value === currentValue);
    if (currentIndex !== -1) defaultIndex = currentIndex;

    return { options, defaultIndex };
}

function parseAcademicOptionsFromDocument(doc) {
    if (!doc || typeof doc.querySelector !== "function") return null;

    const yearData = parseSelectOptions(doc.querySelector("#xnm"));
    const semesterData = parseSelectOptions(doc.querySelector("#xqm"));
    if (yearData.options.length === 0 || semesterData.options.length === 0) return null;

    return {
        yearOptions: yearData.options,
        semesterOptions: semesterData.options,
        defaultYearIndex: yearData.defaultIndex,
        defaultSemesterIndex: semesterData.defaultIndex
    };
}

/**
 * 若当前不在 wfw.gdou.edu.cn / jw.gdou.edu.cn 域下（如停留在统一认证登录页），
 * 无法同源携带教务会话 Cookie，提示用户跳转回零信任入口后再导入。
 */
async function ensureSupportedOrigin() {
    const host = (window.location && window.location.hostname) || "";
    if (TIMETABLE_HOSTS.has(host)) return true;

    const shouldJump = await window.shiguangBridgePromise.showAlert(
        "需要前往教务入口",
        "当前页面不在 wfw.gdou.edu.cn 或 jw.gdou.edu.cn 域下，无法携带登录态 Cookie 请求课表。\n是否立即前往教务入口？跳转完成登录后，请再点一次“导入”。",
        "前往入口"
    );
    if (shouldJump) {
        window.location.href = WFW_ENTRY_URL;
    }
    return false;
}

// ==================== 教务接口 ====================

/**
 * 通过当前会话 Cookie（credentials: "include"）直接请求课表查询页，
 * 校验 #xnm / #xqm 下拉框是否存在，
 * 同时确定可用的反代/直连接口前缀。
 * 成功返回 { yearOptions, semesterOptions, defaultYearIndex, defaultSemesterIndex }；
 * 失败返回 null（通常表示未登录、Cookie 已失效或网络异常）。
 */
async function fetchAcademicOptions() {
    const candidates = getCandidateScheduleBases();

    for (const base of candidates) {
        const url = buildScheduleUrl("xskbcx_cxXskbcxIndex.html", "gnmkdm=N2151&layout=default", base);
        try {
            const response = await fetch(url, {
                method: "GET",
                credentials: "include",
                cache: "no-store"
            });
            if (!response.ok) continue;

            const html = await response.text();
            const doc = new DOMParser().parseFromString(html, "text/html");
            const optionsData = parseAcademicOptionsFromDocument(doc);
            if (!optionsData) continue;

            // 若服务器发生了同源重定向（如剥离反代前缀），以最终 response.url 为准
            let effectiveBase = base;
            if (response.url) {
                try {
                    const finalUrl = new URL(response.url);
                    if (finalUrl.origin === window.location.origin) {
                        const kbIndex = finalUrl.pathname.indexOf("/kbcx/");
                        if (kbIndex >= 0) {
                            effectiveBase = finalUrl.pathname.slice(0, kbIndex);
                        }
                    }
                } catch (e) {
                    // 忽略异常 URL，沿用当前候选前缀
                }
            }
            resolvedScheduleBase = effectiveBase;

            // 学年下拉只保留默认学年附近的范围，避免选项过多
            const selectedYearIndex = optionsData.defaultYearIndex;
            const start = Math.max(0, selectedYearIndex - 2);
            const end = Math.min(optionsData.yearOptions.length, selectedYearIndex + 3);

            return {
                ...optionsData,
                yearOptions: optionsData.yearOptions.slice(start, end),
                defaultYearIndex: selectedYearIndex - start
            };
        } catch (error) {
            continue;
        }
    }

    return null;
}

/**
 * 查询指定学期的周次安排，取出第 1 周的日期作为开学日期，并返回该学期总周数
 * 接口失败时返回 null，不影响主流程
 */
async function fetchSemesterInfo(academicYear, semesterCode) {
    const url = buildScheduleUrl("xskbcxZccx_cxZcByXnxq.html", "gnmkdm=N2154");
    const body = `xnm=${encodeURIComponent(academicYear)}&xqm=${encodeURIComponent(semesterCode)}`;

    try {
        const response = await fetch(url, {
            method: "POST",
            headers: {
                "accept": "application/json, text/javascript, */*; q=0.01",
                "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
                "x-requested-with": "XMLHttpRequest"
            },
            body,
            credentials: "include"
        });

        if (!response.ok) return null;

        const weeks = await response.json();
        if (!Array.isArray(weeks) || weeks.length === 0) return null;

        return {
            startDate: findSemesterStartDate(weeks),
            totalWeeks: weeks.length
        };
    } catch (e) {
        return null;
    }
}

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/**
 * 修正并校验动态获取的作息时间数组
 * - 兼容 "HH:mm" 与 "HH:mm:ss"（截前 5 位）
 * - 修正海大教务实测第 4 节多配的 5 分钟（11:05-11:55 -> 11:05-11:50）
 * - 校验格式合法、起止顺序、从 1 开始连续递增且相邻不重叠
 */
function normalizeFetchedTimeSlots(rows) {
    if (!Array.isArray(rows) || rows.length === 0) return null;

    const seen = new Set();
    const slots = [];

    for (const item of rows) {
        if (!item || item.jcmc == null || !item.qssj || !item.jssj) continue;

        const numText = String(item.jcmc).trim();
        if (!/^\d+$/.test(numText)) continue;
        const num = Number(numText);
        if (!Number.isInteger(num) || num < 1 || seen.has(num)) continue;

        const startTime = String(item.qssj).trim().substring(0, 5);
        let endTime = String(item.jssj).trim().substring(0, 5);
        if (!TIME_PATTERN.test(startTime) || !TIME_PATTERN.test(endTime)) return null;

        // 海大教务 xskbcx_cxRjc 实测第 4 节误填为 11:05-11:55（50 分钟），实际每节 45 分钟
        if (num === 4 && startTime === "11:05" && endTime === "11:55") {
            endTime = "11:50";
        }

        if (startTime >= endTime) return null;

        seen.add(num);
        slots.push({ number: num, startTime, endTime });
    }

    if (slots.length === 0) return null;
    slots.sort((a, b) => a.number - b.number);

    // 与 App 侧 savePresetTimeSlots 校验保持一致：从 1 开始连续且不重叠
    for (let i = 0; i < slots.length; i++) {
        if (slots[i].number !== i + 1) return null;
        if (i > 0 && slots[i].startTime < slots[i - 1].endTime) return null;
    }

    return slots;
}

/**
 * 从正方 /kbcx/xskbcx_cxRjc.html 动态获取基础作息时间
 * 阳江仅使用明确校区编号，其他校区保留空编号重试。
 * 全程失败或校验未通过时返回 null，由调用方回退到内置 TimeSlots。
 */
async function fetchTimeSlots(academicYear, semesterCode, xqhId, campus) {
    const url = buildScheduleUrl("xskbcx_cxRjc.html", "gnmkdm=N2151");
    if (campus.requireCampusId && !xqhId) return null;
    const candidateIds = campus.requireCampusId ? [xqhId] : [xqhId, ""];

    for (const id of [...new Set(candidateIds)]) {
        const body = `xnm=${encodeURIComponent(academicYear)}&xqm=${encodeURIComponent(semesterCode)}&xqh_id=${encodeURIComponent(id)}`;
        const controller = typeof AbortController === "function" ? new AbortController() : null;
        const timeout = controller && setTimeout(() => controller.abort(), 15000);
        try {
            const response = await fetch(url, {
                method: "POST",
                headers: {
                    "accept": "*/*",
                    "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
                    "x-requested-with": "XMLHttpRequest"
                },
                body,
                credentials: "include",
                signal: controller ? controller.signal : undefined
            });

            if (!response.ok) continue;

            const rawText = await response.text();
            let json;
            try {
                json = JSON.parse(rawText);
            } catch (parseError) {
                continue;
            }

            const slots = normalizeFetchedTimeSlots(json);
            if (slots && (!campus.requireCampusId || slots.length >= campus.fallbackSlots.length)) return slots;
        } catch (e) {
            continue;
        } finally {
            clearTimeout(timeout);
        }
    }

    return null;
}

/**
 * 并行请求原始课表 JSON 与学期周次信息
 * 成功返回 { jsonData, semesterInfo }，失败返回 null
 */
async function fetchCoursePayload(academicYear, semesterCode) {
    const body = `xnm=${encodeURIComponent(academicYear)}&xqm=${encodeURIComponent(semesterCode)}&kzlx=ck&xsdm=&kclbdm=`;
    const courseUrl = buildScheduleUrl("xskbcx_cxXsgrkb.html", "gnmkdm=N2151");

    try {
        const [courseResponse, semesterInfo] = await Promise.all([
            fetch(courseUrl, {
                method: "POST",
                headers: {
                    "accept": "application/json, text/javascript, */*; q=0.01",
                    "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
                    "x-requested-with": "XMLHttpRequest"
                },
                body,
                credentials: "include"
            }),
            fetchSemesterInfo(academicYear, semesterCode)
        ]);

        if (!courseResponse.ok) {
            window.shiguangBridge.showToast(`课表请求失败：HTTP ${courseResponse.status}，请重新登录后重试。`);
            return null;
        }

        const rawText = await courseResponse.text();
        let jsonData;
        try {
            jsonData = JSON.parse(rawText);
        } catch (parseError) {
            window.shiguangBridge.showToast("课表接口未返回有效数据，登录态可能已失效，请重新登录。");
            return null;
        }

        if (!jsonData || !Array.isArray(jsonData.kbList) || jsonData.kbList.length === 0) {
            window.shiguangBridge.showToast("未查询到课表数据，请检查学年/学期选择或登录状态。");
            return null;
        }

        return { jsonData, semesterInfo };
    } catch (e) {
        window.shiguangBridge.showToast("获取课表失败，请确认已登录且网络正常后重试。");
        return null;
    }
}

/**
 * 解析考试起止时间（如 "09:00-11:00"、"2027-01-12(09:00-11:00)"、"9:00:00~11:00:00"）
 * 成功返回 { startTime, endTime }（HH:mm），失败返回 null
 */
function parseExamTimeRange(...candidates) {
    for (const raw of candidates) {
        const text = String(raw || "").trim();
        if (!text) continue;
        const match = text.match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*[-~～–—至]\s*(\d{1,2}):(\d{2})(?::\d{2})?/);
        if (!match) continue;

        const startTime = `${match[1].padStart(2, "0")}:${match[2]}`;
        const endTime = `${match[3].padStart(2, "0")}:${match[4]}`;
        if (!TIME_PATTERN.test(startTime) || !TIME_PATTERN.test(endTime)) continue;
        if (startTime >= endTime) continue;

        return { startTime, endTime };
    }
    return null;
}

/**
 * 基于开学日期计算考试所在周次和星期（使用 UTC 计算，避免时区偏差）
 * 若开学日期不是周一，以第 1 周所在周一为基准对齐周次与星期
 */
function resolveExamWeekAndDay(examDateStr, semesterStartDate) {
    const parseUtc = str => {
        const m = String(str || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return null;
        const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        return new Date(ms).toISOString().slice(0, 10) === str ? ms : null;
    };

    const examMs = parseUtc(examDateStr);
    const startMs = parseUtc(semesterStartDate);
    if (examMs === null || startMs === null) return null;

    const DAY_MS = 86400000;
    const startDow = new Date(startMs).getUTCDay() || 7; // 1=周一 ... 7=周日
    const week1MondayMs = startMs - (startDow - 1) * DAY_MS;
    const diffDays = Math.floor((examMs - week1MondayMs) / DAY_MS);
    if (diffDays < 0) return null;

    return {
        week: Math.floor(diffDays / 7) + 1,
        day: (diffDays % 7) + 1
    };
}

/**
 * 将正方考试查询接口返回的行转换为课表课程对象（名称格式：[考试]考试科目）
 */
function parseExamItemsToCourses(items, semesterStartDate) {
    if (!Array.isArray(items) || items.length === 0 || !semesterStartDate) return [];

    const seen = new Set();
    const exams = [];

    for (const raw of items) {
        if (!raw || typeof raw !== "object") continue;

        const rawSubject = raw.kcmc == null ? "" : String(raw.kcmc).trim();
        const fallbackTitle = raw.ksmc == null ? "" : String(raw.ksmc).trim();
        const subject = normalizeCourseName(rawSubject || fallbackTitle);
        if (!subject) continue;

        const examDate = normalizeStartDate(raw.ksrq) || normalizeStartDate(raw.kssj) || normalizeStartDate(raw.ksqssj);
        const timeRange = parseExamTimeRange(raw.kssj, raw.ksqssj, raw.ksrq);
        if (!examDate || !timeRange) continue;

        const weekDay = resolveExamWeekAndDay(examDate, semesterStartDate);
        if (!weekDay) continue;

        const room = String(raw.cdmc || raw.cdxqmc || "").trim();
        const seat = String(raw.zwh || raw.zwxh || "").trim();
        const position = seat ? `${room} ${seat}号座`.trim() : room;
        const examLabel = String(raw.ksmc || raw.ksxz || "").trim();
        const teacher = examLabel && examLabel !== subject ? examLabel : "";

        const course = {
            name: `[考试]${subject}`,
            teacher,
            position,
            day: weekDay.day,
            weeks: [weekDay.week],
            isCustomTime: true,
            customStartTime: timeRange.startTime,
            customEndTime: timeRange.endTime
        };

        const dedupeKey = `${course.name}|${course.position}|${course.day}|${weekDay.week}|${course.customStartTime}|${course.customEndTime}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        exams.push(course);
    }

    return exams;
}

/**
 * 查询本学期考试安排
 * 失败返回 null（不阻断主课表导入）；无考试返回 []
 */
async function fetchExamsAsCourses(academicYear, semesterCode, semesterStartDate) {
    if (!semesterStartDate) return [];

    const url = buildApiUrl("/kwgl/kscx_cxXsksxxIndex.html", "doType=query&gnmkdm=N358105");
    const pageSize = 100;
    const maxPages = 5;
    const allItems = [];
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timeout = controller && setTimeout(() => controller.abort(), 15000);

    try {
        for (let page = 1; page <= maxPages; page++) {
            const body = [
                `xnm=${encodeURIComponent(academicYear)}`,
                `xqm=${encodeURIComponent(semesterCode)}`,
                "ksmcdmb_id=",
                "kch=",
                "kc=",
                "ksrq=",
                "kkbm_id=",
                `queryModel.showCount=${pageSize}`,
                `queryModel.currentPage=${page}`,
                "queryModel.sortName=",
                "queryModel.sortOrder=asc"
            ].join("&");

            const response = await fetch(url, {
                method: "POST",
                headers: {
                    "accept": "application/json, text/javascript, */*; q=0.01",
                    "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
                    "x-requested-with": "XMLHttpRequest"
                },
                body,
                credentials: "include",
                signal: controller ? controller.signal : undefined
            });

            if (!response.ok) return null;

            const rawText = await response.text();
            let jsonData;
            try {
                jsonData = JSON.parse(rawText);
            } catch (parseError) {
                return null;
            }

            if (!jsonData || !Array.isArray(jsonData.items)) return null;

            allItems.push(...jsonData.items);

            const totalRaw = jsonData.totalCount != null ? jsonData.totalCount : jsonData.totalResult;
            const total = /^\d+$/.test(String(totalRaw == null ? "" : totalRaw).trim())
                ? Number(String(totalRaw).trim())
                : 0;

            if (total ? allItems.length >= total : jsonData.items.length < pageSize) break;
            if (!jsonData.items.length || page === maxPages) return null;
        }

        const exams = parseExamItemsToCourses(allItems, semesterStartDate);
        if (exams.length < allItems.length) {
            window.shiguangBridge.showToast("部分考试记录重复或信息不完整，请核对考试安排。");
        }
        return exams;
    } catch (e) {
        return null;
    } finally {
        clearTimeout(timeout);
    }
}

// ==================== 交互 ====================

/**
 * 询问是否将本学期考试安排一并导入为课程（名称：[考试]考试科目）
 */
async function promptIncludeExams() {
    return await window.shiguangBridgePromise.showAlert(
        "导入考试安排",
        "是否同时导入本学期的考试安排？\n考试将以“[考试]考试科目”的形式显示在对应日期。",
        "导入考试"
    );
}

/**
 * 弹出导入确认提示，说明使用前提
 */
async function promptUserToStart() {
    return await window.shiguangBridgePromise.showAlert(
        "广东海洋大学教务系统课表导入",
        "导入前请确认已完成统一网关/教务登录。\n登录后无论停留在哪个页面，点击“导入”都会直接携带登录态请求课表，无需手动跳转课表页。",
        "好的，开始导入"
    );
}

/**
 * 弹出校区选择框，决定使用哪套特殊作息规则
 * 取消返回 null，由调用方终止流程
 */
async function selectCampus() {
    const campusIndex = await window.shiguangBridgePromise.showSingleSelection(
        "选择校区",
        JSON.stringify(CAMPUS_CONFIGS.map(item => item.label)),
        0
    );
    if (campusIndex === null || campusIndex === -1) return null;
    return CAMPUS_CONFIGS[campusIndex];
}

/**
 * 依次弹出学年、学期选择框
 * 选项来自教务课表查询页（#xnm / #xqm），同时验证登录态是否有效；
 * 读取失败表示未登录或 Cookie 已失效，终止后续流程。
 */
async function selectAcademicYearAndSemester() {
    const options = await fetchAcademicOptions();
    if (!options) {
        window.shiguangBridge.showToast("未检测到有效教务登录态，请先完成登录或重新登录后重试。");
        return null;
    }

    const { yearOptions, semesterOptions, defaultYearIndex, defaultSemesterIndex } = options;

    const yearIndex = await window.shiguangBridgePromise.showSingleSelection(
        "选择学年",
        JSON.stringify(yearOptions.map(item => item.text)),
        defaultYearIndex
    );
    if (yearIndex === null || yearIndex === -1) {
        window.shiguangBridge.showToast("未选择学年学期，导入流程终止。");
        return null;
    }

    const semesterIndex = await window.shiguangBridgePromise.showSingleSelection(
        "选择学期",
        JSON.stringify(semesterOptions.map(item => item.text)),
        defaultSemesterIndex
    );
    if (semesterIndex === null || semesterIndex === -1) {
        window.shiguangBridge.showToast("未选择学年学期，导入流程终止。");
        return null;
    }

    return {
        academicYear: yearOptions[yearIndex].value,
        semesterCode: semesterOptions[semesterIndex].value
    };
}

// ==================== 保存 ====================

async function saveCourses(courses) {
    try {
        await window.shiguangBridgePromise.saveImportedCourses(JSON.stringify(courses));
        return true;
    } catch (error) {
        window.shiguangBridge.showToast(`课程保存失败: ${error.message}`);
        return false;
    }
}

/**
 * 将预设作息时间导入 App（优先动态接口返回值，失败回退内置 TimeSlots）
 */
async function importPresetTimeSlots(timeSlots, fallbackSlots) {
    const usedFallback = !Array.isArray(timeSlots) || timeSlots.length === 0;
    const finalTimeSlots = usedFallback ? fallbackSlots : timeSlots;

    if (finalTimeSlots.length === 0) {
        window.shiguangBridge.showToast("警告：时间段为空，未导入时间段信息。");
        return;
    }

    try {
        await window.shiguangBridgePromise.savePresetTimeSlots(JSON.stringify(finalTimeSlots));
        window.shiguangBridge.showToast(
            usedFallback
                ? "未获取到教务作息，已使用内置预设时间段导入。"
                : "已从教务系统动态导入作息时间！"
        );
        return true;
    } catch (error) {
        window.shiguangBridge.showToast("课程已保存，作息导入失败，请手动设置。");
        return false;
    }
}

// ==================== 主流程 ====================

async function runImportFlow() {
    resolvedScheduleBase = null;

    // 0. 确保位于 wfw.gdou.edu.cn / jw.gdou.edu.cn 同源域，便于 fetch 自动携带登录态 Cookie
    if (!(await ensureSupportedOrigin())) return;

    // 1. 确认导入
    const confirmed = await promptUserToStart();
    if (!confirmed) {
        window.shiguangBridge.showToast("用户取消了导入。");
        return;
    }

    // 2. 校验登录态并选择学年学期（直接请求课表页，不再打开 iframe）
    const selection = await selectAcademicYearAndSemester();
    if (!selection) return;

    // 3. 拉取原始课表与校历信息
    const payload = await fetchCoursePayload(selection.academicYear, selection.semesterCode);
    if (payload === null) return;
    const { jsonData, semesterInfo } = payload;

    // 4. 未识别校区时回退到手动选择
    const campusPlan = resolveCampusPlan(jsonData);
    let fallbackCampusConfig;
    let autoDetectPerCourse = false;

    if (campusPlan) {
        fallbackCampusConfig = campusPlan.defaultCampus;
        autoDetectPerCourse = true;
        if (campusPlan.isMultiCampus) {
            window.shiguangBridge.showToast(
                `已自动识别多校区课表（${campusPlan.detectedCampuses.map(item => item.label).join("、")}），按课程匹配作息。`
            );
        } else {
            window.shiguangBridge.showToast(`已自动识别校区：${fallbackCampusConfig.label}`);
        }
    } else {
        fallbackCampusConfig = await selectCampus();
        if (!fallbackCampusConfig) {
            window.shiguangBridge.showToast("未选择校区，导入流程终止。");
            return;
        }
    }

    // 5. 阳江不能使用空校区编号返回的默认作息。
    const otherCampus = campusPlan?.detectedCampuses.find(c => c.fallbackSlots !== fallbackCampusConfig.fallbackSlots);
    const loadSlots = campus => fetchTimeSlots(selection.academicYear, selection.semesterCode,
        extractPrimaryCampusId(jsonData, otherCampus ? campus : null), campus);
    const [fetchedTimeSlots, secondary] = await Promise.all([
        loadSlots(fallbackCampusConfig), otherCampus ? loadSlots(otherCampus) : null
    ]);
    const otherSlots = otherCampus && (secondary || otherCampus.fallbackSlots);

    // 6. 解析课程（含学分与特殊作息打标）
    const courses = parseJsonData(jsonData, fallbackCampusConfig, autoDetectPerCourse, otherSlots);
    if (courses.some(c => c.isCustomTime && (!c.customStartTime || !c.customEndTime))) {
        window.shiguangBridge.showToast("跨校区课程节次超出作息范围，请核对后重试。");
        return;
    }
    if (courses.length === 0) {
        window.shiguangBridge.showToast("未解析到有效课表数据，请检查学年/学期选择或登录状态。");
        return;
    }

    // 7. 可选导入本学期考试安排（以 [考试]考试科目 作为自定义时间课程插入）
    const semesterStartDate = semesterInfo ? semesterInfo.startDate : null;
    let examCourses = [];
    if (semesterStartDate) {
        const includeExams = await promptIncludeExams();
        if (includeExams) {
            const fetchedExams = await fetchExamsAsCourses(
                selection.academicYear,
                selection.semesterCode,
                semesterStartDate
            );
            if (fetchedExams === null) {
                window.shiguangBridge.showToast("考试安排获取失败，已继续导入课程。");
            } else if (fetchedExams.length === 0) {
                window.shiguangBridge.showToast("该学期暂未查询到考试安排。");
            } else {
                examCourses = fetchedExams;
                window.shiguangBridge.showToast(`已读取到 ${examCourses.length} 场考试安排。`);
            }
        }
    } else {
        window.shiguangBridge.showToast("未获取到开学日期，已跳过考试安排导入。");
    }

    const allCourses = examCourses.length > 0 ? [...courses, ...examCourses] : courses;

    // 总周数取接口返回值与课程/考试最大周次中的较大者，保证不截断课表及期末周考试
    const maxWeek = allCourses.reduce((max, c) => Math.max(max, ...c.weeks), 0);
    const config = {
        semesterStartDate,
        semesterTotalWeeks: Math.max(maxWeek, semesterInfo ? semesterInfo.totalWeeks : 20)
    };

    // 8. 保存课程（含已勾选导入的考试）
    if (!(await saveCourses(allCourses))) return;

    let configSaved = false;
    // 9. 保存课表配置（开学日期、总周数）
    try {
        await window.shiguangBridgePromise.saveCourseConfig(JSON.stringify(config));
        configSaved = true;
        let msg = `课表配置更新成功！总周数：${config.semesterTotalWeeks}周。`;
        if (config.semesterStartDate) msg += ` 开学日期：${config.semesterStartDate}`;
        window.shiguangBridge.showToast(msg);
    } catch (error) {
        window.shiguangBridge.showToast(`课表配置保存失败: ${error.message}`);
    }

    // 10. 导入预设作息时间（动态优先，失败回退内置 TimeSlots）
    if (!await importPresetTimeSlots(fetchedTimeSlots, fallbackCampusConfig.fallbackSlots) || !configSaved) return;

    const summary = examCourses.length > 0
        ? `导入成功，共导入 ${courses.length} 门课程和 ${examCourses.length} 场考试！`
        : `课程导入成功，共导入 ${courses.length} 门课程！`;
    window.shiguangBridge.showToast(summary);
    window.shiguangBridge.showToast(`若课程时间有误，请提交issue或联系开发者！`);
    window.shiguangBridge.notifyTaskCompletion();
}

runImportFlow();
})();
