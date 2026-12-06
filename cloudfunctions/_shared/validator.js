function validateString(val, name, { required = true, minLen = 1, maxLen = 500 } = {}) {
  if (val === undefined || val === null || val === '') {
    return required ? `${name} 不能为空` : null;
  }
  if (typeof val !== 'string') return `${name} 必须是字符串`;
  if (val.length < minLen) return `${name} 长度不能少于 ${minLen} 个字符`;
  if (val.length > maxLen) return `${name} 长度不能超过 ${maxLen} 个字符`;
  return null;
}

function validateNumber(val, name, { required = true, min, max, integer = false } = {}) {
  if (val === undefined || val === null) {
    return required ? `${name} 不能为空` : null;
  }
  if (typeof val !== 'number' || isNaN(val)) return `${name} 必须是数字`;
  if (integer && !Number.isInteger(val)) return `${name} 必须是整数`;
  if (min !== undefined && val < min) return `${name} 不能小于 ${min}`;
  if (max !== undefined && val > max) return `${name} 不能大于 ${max}`;
  return null;
}

function validateStudentId(val, { required = true } = {}) {
  if (!val) return required ? '学号不能为空' : null;
  if (!/^\d{8,12}$/.test(val)) return '学号格式不正确（应为8-12位数字）';
  return null;
}

function validateEmail(val, { required = true } = {}) {
  if (!val) return required ? '邮箱不能为空' : null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) return '邮箱格式不正确';
  return null;
}

function validateDate(val, name, { required = true } = {}) {
  if (!val) return required ? `${name} 不能为空` : null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return `${name} 格式不正确（应为 YYYY-MM-DD）`;
  if (isNaN(new Date(val).getTime())) return `${name} 不是有效日期`;
  return null;
}

function validateArray(val, name, { required = true, minLen = 0, maxLen = 1000 } = {}) {
  if (!val) return required ? `${name} 不能为空` : null;
  if (!Array.isArray(val)) return `${name} 必须是数组`;
  if (val.length < minLen) return `${name} 不能少于 ${minLen} 项`;
  if (val.length > maxLen) return `${name} 不能超过 ${maxLen} 项`;
  return null;
}

module.exports = {
  validateString,
  validateNumber,
  validateStudentId,
  validateEmail,
  validateDate,
  validateArray,
};
