const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 10000;
const MAX_STUDENTS = 1000;
const HEADER = /^(学号|学生学号|学籍号|studentid|studentnumber)$/i;
const normalizeHeader = value => String(value || '').replace(/[\s_\-：:]/g, '');

function checkArchiveSize(bytes) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let expanded = 0;
    for (let i = 0; i + 46 <= data.length; i++) {
        if (view.getUint32(i, true) !== 0x02014b50) continue;
        expanded += view.getUint32(i + 24, true);
        if (expanded > 32 * 1024 * 1024) throw new Error('表格展开后过大，请删除无关工作表和多余格式后重试');
        i += 45 + view.getUint16(i + 28, true) + view.getUint16(i + 30, true) + view.getUint16(i + 32, true);
    }
}

function parseWorkbook(bytes, fileName = '') {
    if (bytes.byteLength > MAX_FILE_BYTES) throw new Error('文件超过 5 MB，请拆分后导入');
    checkArchiveSize(bytes);
    const XLSX = require('./xlsx.full.min');

    const csvEncoding = /\.csv$/i.test(fileName) ? { codepage: 65001 } : {};
    const book = XLSX.read(bytes, { type: 'array', ...csvEncoding, raw: true, cellFormula: true, cellText: true, sheetRows: MAX_ROWS + 2 });
    if (!book.SheetNames.length) throw new Error('文件中没有工作表');
    return book;
}

function describeSheet(book, sheetIndex) {
    const XLSX = require('./xlsx.full.min');
    const sheet = book.Sheets[book.SheetNames[sheetIndex]];
    if (!sheet || !sheet['!ref']) throw new Error('该工作表为空，请选择其他工作表');
    const range = XLSX.utils.decode_range(sheet['!fullref'] || sheet['!ref']);
    if (range.e.r - range.s.r + 1 > MAX_ROWS) throw new Error('工作表超过 10000 行，请拆分后导入');
    if (range.e.c > 255) throw new Error('工作表列数过多，请只保留导入所需的列');
    const matches = [];
    for (let row = range.s.r; row <= Math.min(range.e.r, range.s.r + 19); row++) {
        for (let col = range.s.c; col <= range.e.c; col++) {
            const cell = sheet[XLSX.utils.encode_cell({ r: row, c: col })];
            if (cell && HEADER.test(normalizeHeader(cell.v))) matches.push({ column: col, headerRow: row });
        }
    }
    const selected = matches.length === 1 ? matches[0] : null;
    const headerRow = selected ? selected.headerRow : range.s.r;
    const columns = [];
    for (let col = range.s.c; col <= range.e.c; col++) {
        const cell = sheet[XLSX.utils.encode_cell({ r: headerRow, c: col })];
        columns.push({ index: col, label: `${XLSX.utils.encode_col(col)} 列 · ${String(cell ? cell.v : '空列').slice(0, 24)}` });
    }
    return { columns, selected, range };
}

function extractStudents(book, sheetIndex, column) {
    const XLSX = require('./xlsx.full.min');
    const info = describeSheet(book, sheetIndex);
    if (!Number.isInteger(column) || column < info.range.s.c || column > info.range.e.c) throw new Error('请选择学号列');
    const sheet = book.Sheets[book.SheetNames[sheetIndex]];
    let firstRow = info.range.s.r;
    for (let r = firstRow; r <= Math.min(info.range.e.r, firstRow + 19); r++) {
        const cell = sheet[XLSX.utils.encode_cell({ r, c: column })];
        if (cell && HEADER.test(normalizeHeader(cell.v))) { firstRow = r + 1; break; }
    }
    const ids = new Set();
    const errors = [];
    let duplicateCount = 0;
    let emptyCount = 0;
    for (let row = firstRow; row <= info.range.e.r; row++) {
        const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })];
        if (!cell || (!cell.f && (cell.v == null || String(cell.v).trim() === ''))) { emptyCount++; continue; }
        let value = String(cell.v == null ? '' : cell.v).trim();
        if (cell.t === 'n' && /^\d{6,12}$/.test(cell.w || '')) value = cell.w;
        let reason = '';
        if (cell.f) reason = '公式学号请先粘贴为文本值';
        else if (cell.t === 'n' && /e[+\-]?\d/i.test(cell.w || '')) reason = '科学计数法请改为文本学号';
        else if (!/^\d{6,12}$/.test(value)) reason = '学号需为 6–12 位数字';
        if (reason) { errors.push({ row: row + 1, value: value.slice(0, 30), reason }); continue; }
        if (ids.has(value)) duplicateCount++;
        ids.add(value);
    }
    if (ids.size > MAX_STUDENTS) throw new Error('有效学号超过 1000 人，请拆分文件');
    const studentIds = Array.from(ids);
    return { studentIds, validCount: studentIds.length, duplicateCount, emptyCount,
        errorCount: errors.length, errors, preview: studentIds.slice(0, 20) };
}

module.exports = { MAX_FILE_BYTES, MAX_STUDENTS, parseWorkbook, describeSheet, extractStudents };
