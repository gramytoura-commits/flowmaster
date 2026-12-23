const TYPES = ['goto', 'fill', 'select', 'extractText', 'click', 'clickIfVisible', 'failIfVisible', 'waitFor', 'check', 'wait', 'captcha', 'confirmAccount'];
function validateAutomation(value, flow) {
  const fail = message => { throw Object.assign(new Error(message), { status: 400 }); };
  if (!value || !['script', 'visual'].includes(value.mode) || !Array.isArray(value.steps) || value.steps.length > 60) fail('Choose a mode and up to 60 steps.');
  if (value.mode === 'visual' && !value.steps.length) fail('Add at least one action.');
  const allowedVariables = new Set([...flow.fields.map(field => field.name), 'GENERATED_PASSWORD', 'ACCOUNT_PASSWORD']);
  const text = (value, label, max = 2048) => {
    if (typeof value !== 'string' || !value.trim() || value.length > max) fail(`Invalid ${label}.`);
    for (const match of value.matchAll(/\{\{([^{}]+)\}\}/g)) if (!allowedVariables.has(match[1])) fail(`Unknown variable: ${match[1]}`);
    return value;
  };
  const steps = value.steps.map((step, index) => {
    if (!step || !TYPES.includes(step.type)) fail(`Invalid action at step ${index + 1}.`);
    const result = { type: step.type };
    if (['fill', 'select', 'extractText', 'click', 'clickIfVisible', 'failIfVisible', 'waitFor', 'check', 'confirmAccount'].includes(step.type)) result.selector = text(step.selector, 'selector', 1000);
    if (step.type === 'extractText') {
      if (typeof step.variable !== 'string' || !/^[A-Z][A-Z0-9_]{0,63}$/.test(step.variable) || allowedVariables.has(step.variable)) fail('Use a unique variable name such as ACCOUNT_ID (uppercase letters, numbers and underscores).');
      result.variable = step.variable; allowedVariables.add(step.variable);
    }
    if (step.type === 'clickIfVisible') result.unless = step.unless ? text(step.unless, 'skip selector', 1000) : '';
    if (step.type === 'goto') {
      result.url = text(step.url, 'URL');
      try { if (!['https:', 'http:'].includes(new URL(result.url).protocol)) throw Error(); } catch { fail('Open URL requires an HTTP or HTTPS URL.'); }
    }
    if (['fill', 'select'].includes(step.type)) result.value = text(step.value, 'input value');
    if (step.type === 'wait') {
      if (!Number.isInteger(step.ms) || step.ms < 0 || step.ms > 60000) fail('Wait must be 0–60000 milliseconds.');
      result.ms = step.ms;
    }
    if (step.type === 'confirmAccount') {
      if (flow.id !== 'inbox') fail('Confirm account is available for Inbox.eu flows.');
      result.text = text(step.text, 'success text');
      result.password = text(step.password, 'password variable');
      if (!/^\{\{(?:GENERATED_PASSWORD|INBOX_PASSWORD|ACCOUNT_PASSWORD)\}\}$/.test(result.password)) fail('Use a password variable for account confirmation.');
      if (!value.steps.slice(0, index).some(previous => previous?.type === 'fill' && previous.value === result.password)) fail('Fill the password using the same variable before confirming the account.');
    }
    return result;
  });
  return { mode: value.mode, steps };
}
module.exports = { validateAutomation };
