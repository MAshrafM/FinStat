// backend/utils/ruleEngine.js
const vm = require('vm');

const MAX_REGEX_PATTERN_LENGTH = 500;
const REGEX_EVAL_SCRIPT = new vm.Script('result = new RegExp(pattern, flags).test(str);');

/**
 * Executes a regular expression test inside an isolated vm context
 * with a timeout guard to protect the Node.js event loop from ReDoS.
 *
 * @param {string} pattern - Regular expression pattern
 * @param {string} sampleText - Input sample string
 * @param {number} [timeoutMs=100] - Timeout in milliseconds (default: 100ms)
 * @param {string} [flags='i'] - RegExp flags (default: 'i')
 * @returns {boolean} Whether pattern matched within the timeout window
 */
function testRegexWithTimeout(pattern, sampleText, timeoutMs = 100, flags = 'i') {
  if (typeof pattern !== 'string' || pattern.length === 0 || pattern.length > MAX_REGEX_PATTERN_LENGTH) {
    return false;
  }
  try {
    const context = {
      str: (sampleText || '').toString(),
      pattern,
      flags,
      result: false,
    };
    vm.createContext(context);
    REGEX_EVAL_SCRIPT.runInContext(context, { timeout: timeoutMs });
    return Boolean(context.result);
  } catch {
    // Timed out or regex syntax error; fail safe without blocking event loop
    return false;
  }
}

/**
 * Tests whether a target string satisfies a given rule condition.
 * @param {string} targetValue
 * @param {'contains' | 'equals' | 'startsWith' | 'endsWith' | 'regex'} operator
 * @param {string} ruleValue
 * @returns {boolean}
 */
function matchesRule(targetValue, operator, ruleValue) {
  if (ruleValue === undefined || ruleValue === null) return false;
  const str = (targetValue || '').toString().trim();
  const val = ruleValue.toString().trim();

  switch (operator) {
    case 'contains':
      return str.toLowerCase().includes(val.toLowerCase());
    case 'equals':
      return str.toLowerCase() === val.toLowerCase();
    case 'startsWith':
      return str.toLowerCase().startsWith(val.toLowerCase());
    case 'endsWith':
      return str.toLowerCase().endsWith(val.toLowerCase());
    case 'regex':
      return testRegexWithTimeout(val, str, 50, 'i');
    default:
      return false;
  }
}

/**
 * Evaluates active categorization rules (highest priority first) against an expenditure.
 * @param {object} expenditure - Object with description, paymentMethod, merchant, etc.
 * @param {Array<object>} rules - Array of active CategorizationRule documents or objects.
 * @returns {{ category: string, matchedRule: object } | null}
 */
function evaluateRules(expenditure, rules = []) {
  if (!expenditure || !Array.isArray(rules) || rules.length === 0) {
    return null;
  }

  // Ensure rules are sorted by priority descending
  const sortedRules = [...rules]
    .filter((r) => r.isActive !== false)
    .sort((a, b) => (b.priority || 0) - (a.priority || 0));

  for (const rule of sortedRules) {
    let targetValue = '';

    if (rule.field === 'description') {
      targetValue = expenditure.description || '';
    } else if (rule.field === 'paymentMethod') {
      targetValue = expenditure.paymentMethod || '';
    } else if (rule.field === 'merchant') {
      targetValue = expenditure.merchant || expenditure.description || '';
    } else {
      targetValue = expenditure[rule.field] || '';
    }

    if (matchesRule(targetValue, rule.operator, rule.value)) {
      return {
        category: rule.category,
        matchedRule: rule,
      };
    }
  }

  return null;
}

/**
 * Helper to test a rule against a sample text.
 * Uses testRegexWithTimeout (100ms vm guard) for regex rules to protect the event loop.
 *
 * @param {object} rule - Rule definition containing operator, value, category
 * @param {string} sampleText - Sample text input
 * @returns {{ matched: boolean, category: string | null }}
 */
function testRule(rule, sampleText) {
  if (!rule) {
    return { matched: false, category: null };
  }

  let isMatch = false;
  if (rule.operator === 'regex') {
    isMatch = testRegexWithTimeout(rule.value, sampleText, 100, 'i');
  } else {
    isMatch = matchesRule(sampleText, rule.operator, rule.value);
  }

  return {
    matched: isMatch,
    category: isMatch ? rule.category : null,
  };
}

module.exports = {
  matchesRule,
  evaluateRules,
  testRule,
  testRegexWithTimeout,
};
